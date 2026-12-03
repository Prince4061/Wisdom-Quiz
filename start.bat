@echo off
title Wisdom The Global World School - Quiz Buzzer Server
cd /d "%~dp0"

if not exist "backend\.venv\Scripts\python.exe" (
    echo [ERROR] Python virtual environment not found at backend\.venv
    pause
    exit /b 1
)

echo Starting Wisdom Quiz Buzzer Server...
echo Press Ctrl+C to stop the server.
echo.
start "" http://127.0.0.1:5000/admin
backend\.venv\Scripts\python.exe backend\app.py
pause
