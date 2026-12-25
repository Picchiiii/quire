@echo off
rem Installs (or updates) Quire on the phone connected by USB.
cd /d "%~dp0"
adb start-server >nul 2>&1
adb get-state >nul 2>&1
if errorlevel 1 (
  echo.
  echo The phone isn't ready. Unlock it, plug it in, and tap "Allow" on the USB debugging message.
  echo If no message appears: Settings ^> Developer options ^> USB debugging, then unplug and plug in again.
  echo.
  pause
  exit /b 1
)
adb install -r "release\Quire.apk"
if not errorlevel 1 adb shell am start -n app.quire/.MainActivity
pause
