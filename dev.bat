@echo off
rem Windows zonder make: dubbelklik dit bestand of typ "dev" in een terminal in deze map.
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 goto plain
py -3.11 -c "" >nul 2>nul
if errorlevel 1 goto py3
py -3.11 scripts\dev.py %*
goto :eof
:py3
py -3 scripts\dev.py %*
goto :eof
:plain
python scripts\dev.py %*
