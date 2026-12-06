// LWTVBridge: NinjaTrader 8 add-on for the LW TV terminal.
//
// Connects (outbound, only to this PC) to ws://127.0.0.1:8000/ws/ninjatrader and answers
// bar requests from the terminal with data from the connection NinjaTrader is using
// (for example your Tradovate / NinjaTrader CME subscription). Read only: it never
// touches accounts or orders. Install: see README.md in this folder.
//
// Written for C# 5 so it compiles on every NinjaTrader 8 version.

#region Using declarations
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Net.WebSockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using NinjaTrader.Cbi;
using NinjaTrader.Data;
using NinjaTrader.NinjaScript;
#endregion

namespace NinjaTrader.NinjaScript.AddOns
{
    public class LWTVBridge : AddOnBase
    {
        private const string Url = "ws://127.0.0.1:8000/ws/ninjatrader";
        private static readonly DateTime Epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        private static readonly Regex Field = new Regex("\"(\\w+)\"\\s*:\\s*(?:\"((?:[^\"\\\\]|\\\\.)*)\"|(true|false|-?[0-9.]+))");

        private class Sub
        {
            public BarsRequest Request;
            public EventHandler<BarsUpdateEventArgs> Handler;
            public bool IsDay;
        }

        private CancellationTokenSource cts;
        private BlockingCollection<string> outbox;
        private readonly ConcurrentDictionary<string, Sub> subs = new ConcurrentDictionary<string, Sub>();
        private bool started;
        private bool wasConnected;
        private bool failLogged;

        protected override void OnStateChange()
        {
            if (State == State.SetDefaults)
            {
                Name = "LWTVBridge";
                Description = "Geeft live bars door aan de LW TV terminal op deze pc (alleen lezen).";
            }
            else if (State == State.Configure || State == State.Active)
            {
                StartBridge();
            }
            else if (State == State.Terminated)
            {
                if (cts != null) cts.Cancel();
                ClearSubs();
            }
        }

        // Some NinjaTrader versions never pass an add-on through Configure/Active, but every
        // add-on gets OnWindowCreated when the Control Center opens, so start there as well.
        protected override void OnWindowCreated(Window window)
        {
            StartBridge();
        }

        private void StartBridge()
        {
            if (started) return;
            started = true;
            cts = new CancellationTokenSource();
            CancellationToken token = cts.Token;
            Log("gestart (versie 2), ik zoek de terminal op " + Url);
            Task.Run(() => RunLoop(token));
        }

        // ------------------------------------------------------------ connection
        private async Task RunLoop(CancellationToken ct)
        {
            while (!ct.IsCancellationRequested)
            {
                BlockingCollection<string> box = new BlockingCollection<string>();
                try
                {
                    using (ClientWebSocket sock = new ClientWebSocket())
                    {
                        await sock.ConnectAsync(new Uri(Url), ct);
                        outbox = box;
                        wasConnected = true;
                        failLogged = false;
                        Log("verbonden met de terminal");
                        Task sender = Task.Run(() => SendLoop(sock, box, ct));
                        Enqueue("{\"op\":\"hello\",\"version\":1}");
                        await ReceiveLoop(sock, ct);
                    }
                }
                catch (Exception e)
                {
                    // terminal not running yet: try again every 5 seconds, say so only once
                    if (!failLogged && !ct.IsCancellationRequested)
                    {
                        failLogged = true;
                        Exception inner = e.InnerException != null ? e.InnerException : e;
                        Log("terminal niet bereikbaar (" + inner.Message + "). Draait dev.bat? Ik blijf het elke 5 seconden proberen.");
                    }
                }
                outbox = null;
                box.CompleteAdding();
                ClearSubs();
                if (wasConnected)
                {
                    wasConnected = false;
                    Log("verbinding met de terminal verbroken, ik probeer opnieuw");
                }
                try { await Task.Delay(5000, ct); } catch (Exception) { }
            }
        }

        private static void SendLoop(ClientWebSocket sock, BlockingCollection<string> box, CancellationToken ct)
        {
            try
            {
                foreach (string s in box.GetConsumingEnumerable(ct))
                {
                    byte[] bytes = Encoding.UTF8.GetBytes(s);
                    sock.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, ct).Wait();
                }
            }
            catch (Exception) { }
        }

        private async Task ReceiveLoop(ClientWebSocket sock, CancellationToken ct)
        {
            byte[] buf = new byte[16384];
            StringBuilder sb = new StringBuilder();
            while (sock.State == WebSocketState.Open && !ct.IsCancellationRequested)
            {
                WebSocketReceiveResult r = await sock.ReceiveAsync(new ArraySegment<byte>(buf), ct);
                if (r.MessageType == WebSocketMessageType.Close) return;
                sb.Append(Encoding.UTF8.GetString(buf, 0, r.Count));
                if (!r.EndOfMessage) continue;
                string msg = sb.ToString();
                sb.Clear();
                try { Handle(msg); }
                catch (Exception e) { Log("fout bij verzoek: " + e.Message); }
            }
        }

        private void Enqueue(string s)
        {
            BlockingCollection<string> box = outbox;
            if (box == null) return;
            try { box.Add(s); } catch (Exception) { }
        }

        // ------------------------------------------------------------ requests
        private void Handle(string json)
        {
            Dictionary<string, string> m = new Dictionary<string, string>();
            foreach (Match x in Field.Matches(json))
                m[x.Groups[1].Value] = x.Groups[2].Success ? x.Groups[2].Value : x.Groups[3].Value;
            string op, id;
            m.TryGetValue("op", out op);
            if (!m.TryGetValue("id", out id)) id = "";
            if (op == "unsub") { RemoveSub(id); return; }
            if (op != "sub") return;
            Log("verzoek: " + json);

            string name, period, valueS, daysS, liveS;
            m.TryGetValue("instrument", out name);
            m.TryGetValue("period", out period);
            m.TryGetValue("value", out valueS);
            m.TryGetValue("days", out daysS);
            m.TryGetValue("live", out liveS);
            int value = 1, days = 5;
            int.TryParse(valueS, NumberStyles.Integer, CultureInfo.InvariantCulture, out value);
            int.TryParse(daysS, NumberStyles.Integer, CultureInfo.InvariantCulture, out days);
            bool live = liveS == "true";

            Instrument inst = Instrument.GetInstrument(name);
            if (inst == null) { SendErr(id, "NinjaTrader kent instrument '" + name + "' niet"); return; }

            BarsPeriodType type;
            if (period == "second") type = BarsPeriodType.Second;
            else if (period == "day") type = BarsPeriodType.Day;
            else type = BarsPeriodType.Minute;
            bool isDay = type == BarsPeriodType.Day;

            BarsRequest br = new BarsRequest(inst, DateTime.Now.AddDays(-Math.Max(1, days)), DateTime.Now);
            br.BarsPeriod = new BarsPeriod { BarsPeriodType = type, Value = Math.Max(1, value) };
            br.TradingHours = inst.MasterInstrument.TradingHours;

            if (live)
            {
                Sub sub = new Sub { Request = br, IsDay = isDay };
                sub.Handler = (sender, e) =>
                {
                    for (int i = e.MinIndex; i <= e.MaxIndex; i++)
                    {
                        StringBuilder b = new StringBuilder("{\"op\":\"bar\",\"id\":\"").Append(id).Append("\",\"bar\":");
                        AppendBar(b, e.BarsSeries.GetTime(i), e.BarsSeries.GetOpen(i), e.BarsSeries.GetHigh(i),
                            e.BarsSeries.GetLow(i), e.BarsSeries.GetClose(i), Convert.ToDouble(e.BarsSeries.GetVolume(i)), isDay);
                        Enqueue(b.Append('}').ToString());
                    }
                };
                br.Update += sub.Handler;
                RemoveSub(id);
                subs[id] = sub;
            }

            br.Request(new Action<BarsRequest, ErrorCode, string>((req, code, err) =>
            {
                if (code != ErrorCode.NoError)
                {
                    SendErr(id, "NinjaTrader gaf geen data voor " + name + ": " + code + " " + err);
                    RemoveSub(id);
                    if (!live) req.Dispose();
                    return;
                }
                StringBuilder sb = new StringBuilder("{\"op\":\"hist\",\"id\":\"").Append(id).Append("\",\"bars\":[");
                for (int i = 0; i < req.Bars.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    AppendBar(sb, req.Bars.GetTime(i), req.Bars.GetOpen(i), req.Bars.GetHigh(i), req.Bars.GetLow(i),
                        req.Bars.GetClose(i), Convert.ToDouble(req.Bars.GetVolume(i)), isDay);
                }
                Enqueue(sb.Append("]}").ToString());
                if (!live) req.Dispose();
            }));
        }

        private static void AppendBar(StringBuilder sb, DateTime t, double o, double h, double l, double c, double v, bool isDay)
        {
            long ts;
            if (isDay)
                ts = (long)(new DateTime(t.Year, t.Month, t.Day, 0, 0, 0, DateTimeKind.Utc) - Epoch).TotalSeconds;
            else
            {
                DateTime utc = TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(t, DateTimeKind.Unspecified),
                    NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo);
                ts = (long)(utc - Epoch).TotalSeconds;  // NinjaTrader stamps a bar at its END
            }
            CultureInfo ci = CultureInfo.InvariantCulture;
            sb.Append('[').Append(ts.ToString(ci)).Append(',')
              .Append(o.ToString("R", ci)).Append(',').Append(h.ToString("R", ci)).Append(',')
              .Append(l.ToString("R", ci)).Append(',').Append(c.ToString("R", ci)).Append(',')
              .Append(v.ToString("R", ci)).Append(']');
        }

        private void SendErr(string id, string message)
        {
            Log(message);
            Enqueue("{\"op\":\"err\",\"id\":\"" + id + "\",\"message\":\"" + message.Replace("\\", "\\\\").Replace("\"", "'") + "\"}");
        }

        private void RemoveSub(string id)
        {
            Sub sub;
            if (!subs.TryRemove(id, out sub)) return;
            try
            {
                sub.Request.Update -= sub.Handler;
                sub.Request.Dispose();
            }
            catch (Exception) { }
        }

        private void ClearSubs()
        {
            foreach (string id in new List<string>(subs.Keys)) RemoveSub(id);
        }

        private void Log(string msg)
        {
            try { NinjaTrader.Code.Output.Process("LWTVBridge: " + msg, PrintTo.OutputTab1); } catch (Exception) { }
        }
    }
}
