"""Start backend (FastAPI) and frontend (Vite) together. Used by `make dev` and dev.bat.

First run creates .venv, installs Python packages and npm packages. Later runs skip
that unless backend/requirements.txt or frontend/package.json changed.
"""
from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WIN = os.name == "nt"
VENV = ROOT / ".venv"
PY = VENV / ("Scripts/python.exe" if WIN else "bin/python")
NPM = shutil.which("npm.cmd" if WIN else "npm") or "npm"


def run(cmd, **kw):
    print("+", " ".join(str(c) for c in cmd), flush=True)
    subprocess.check_call(cmd, **kw)


def digest(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()[:16]


def setup():
    if sys.version_info < (3, 10):
        sys.exit("Python 3.10 of nieuwer nodig (3.11 aangeraden).")
    if not PY.exists():
        run([sys.executable, "-m", "venv", str(VENV)])
    req = ROOT / "backend" / "requirements.txt"
    stamp = VENV / ".req-stamp"
    if not stamp.exists() or stamp.read_text() != digest(req):
        run([str(PY), "-m", "pip", "install", "--upgrade", "pip"])
        run([str(PY), "-m", "pip", "install", "-r", str(req)])
        # first OpenBB import builds its python interface; do it now instead of on the first request
        run([str(PY), "-c", "from openbb import obb; print('OpenBB ok')"])
        stamp.write_text(digest(req))
    fe = ROOT / "frontend"
    pstamp = fe / "node_modules" / ".pkg-stamp"
    if not pstamp.exists() or pstamp.read_text() != digest(fe / "package.json"):
        run([NPM, "install"], cwd=fe)
        pstamp.write_text(digest(fe / "package.json"))
    env = ROOT / ".env"
    if not env.exists():
        shutil.copy(ROOT / ".env.example", env)
        print("Lege .env aangemaakt. Vul FRED_API_KEY in voor macro data (optioneel).")


def main():
    setup()
    if "--setup-only" in sys.argv:
        return
    procs = [
        subprocess.Popen(
            [str(PY), "-m", "uvicorn", "app.main:app", "--app-dir", "backend", "--host", "127.0.0.1", "--port", "8000", "--reload", "--reload-dir", "backend"],
            cwd=ROOT,
        ),
        subprocess.Popen([NPM, "run", "dev"], cwd=ROOT / "frontend"),
    ]
    print("\nTerminal draait op http://localhost:5173  (Ctrl+C stopt alles)\n", flush=True)
    try:
        while all(p.poll() is None for p in procs):
            time.sleep(0.5)
    except KeyboardInterrupt:
        pass
    finally:
        for p in procs:
            if p.poll() is None:
                p.terminate()
        for p in procs:
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()


if __name__ == "__main__":
    main()
