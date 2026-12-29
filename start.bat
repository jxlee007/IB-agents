@echo off
setlocal
TITLE IB Agents - Stack Launcher
cd /d "%~dp0"

echo ========================================================
echo   IB Agents - Backend ^& Frontend Launcher
echo ========================================================
echo.

REM Locate Python virtual environment (.venv at root or backend\.venv), or fall back to system Python
set "VENV_ACTIVATE="
set "PY_EXE=python"
if exist ".venv\Scripts\activate.bat" (
    set "VENV_ACTIVATE=.venv\Scripts\activate.bat"
    set "PY_EXE=.venv\Scripts\python.exe"
) else if exist "backend\.venv\Scripts\activate.bat" (
    set "VENV_ACTIVATE=backend\.venv\Scripts\activate.bat"
    set "PY_EXE=backend\.venv\Scripts\python.exe"
)

echo [1/3] Seeding demo data (idempotent)...
"%PY_EXE%" backend\scripts\seed_demo.py
if errorlevel 1 (
    echo [WARN] Demo seed returned a non-zero exit code. Check PostgreSQL connection.
)
echo.

echo [2/3] Launching Backend (FastAPI on port 8000)...
if defined VENV_ACTIVATE (
    start "IB Agents - Backend" cmd /k "cd /d "%~dp0" && call "%VENV_ACTIVATE%" && python -m uvicorn backend.app.main:app --reload --host 127.0.0.1 --port 8000"
) else (
    echo [WARN] No .venv found; using system Python.
    start "IB Agents - Backend" cmd /k "cd /d "%~dp0" && python -m uvicorn backend.app.main:app --reload --host 127.0.0.1 --port 8000"
)

echo [3/3] Launching Frontend (Vite on port 5173)...
if not exist "frontend\node_modules" (
    echo [WARN] frontend\node_modules not found. Installing dependencies first...
    start "IB Agents - Frontend" cmd /k "cd /d "%~dp0frontend" && npm install && npm run dev"
) else (
    start "IB Agents - Frontend" cmd /k "cd /d "%~dp0frontend" && npm run dev"
)

echo.
echo ========================================================
echo   Services launched in separate windows!
echo   - Backend API:  http://127.0.0.1:8000
echo   - Swagger Docs: http://127.0.0.1:8000/docs
echo   - Frontend UI:  http://localhost:5173
echo ========================================================
echo.
endlocal
