@echo off
rem Start the NSE Predictor app on Windows. Needs Python 3.8+ from python.org (tick "Add to PATH").
cd /d "%~dp0"
where py >nul 2>nul && (py -3 -m pip install -q numpy certifi & py -3 app\server.py) || (python -m pip install -q numpy certifi & python app\server.py)
pause
