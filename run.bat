@echo off
chcp 65001 >nul
cd /d "%~dp0"
type "%~dp0_banner.txt"
echo.

if not exist "node_modules\playwright-core" (
  echo [setup] installing node dependencies ...
  call npm install || goto :fail
)
python -c "import ddddocr, openpyxl" 2>nul || (
  echo [error] python deps missing. run: pip install -r requirements.txt
  goto :fail
)

if "%~1"=="" (
  set /p XLSX=Drag the xlsx file here, or type its path: 
) else (
  set XLSX=%~1
)

echo.
echo [run] %XLSX%
node src/index.mjs --xlsx "%XLSX%" --fill
echo.
echo [exit] code=%errorlevel%
pause
exit /b 0

:fail
echo.
pause
exit /b 1
