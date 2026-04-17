@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo ==========================================
echo  Simulasi Chat Encrypted - mode PRODUKSI
echo  (build lalu start, bukan dev server)
echo ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js belum terpasang. Pasang dari https://nodejs.org/ lalu jalankan file ini lagi.
  echo.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo npm tidak ditemukan ^(biasanya ikut dengan Node.js^).
  echo.
  pause
  exit /b 1
)

if not exist "backend\node_modules\" (
  echo [Backend] folder node_modules belum ada - menjalankan npm install...
  pushd backend
  call npm install
  if errorlevel 1 goto :Failed
  popd
) else (
  echo [Backend] node_modules sudah ada - melewati npm install.
)

if not exist "frontend\node_modules\" (
  echo [Frontend] folder node_modules belum ada - menjalankan npm install...
  pushd frontend
  call npm install
  if errorlevel 1 goto :Failed
  popd
) else (
  echo [Frontend] node_modules sudah ada - melewati npm install.
)

echo.
echo [Backend] npm run build...
pushd backend
call npm run build
if errorlevel 1 goto :Failed
popd

echo.
echo [Frontend] npm run build...
pushd frontend
call npm run build
if errorlevel 1 goto :Failed
popd

echo.
echo Menjalankan backend di jendela terpisah ^(production^):
echo   Backend  -^> http://localhost:3001
echo.
echo Frontend tetap di jendela ini ^(production^):
echo   Frontend -^> http://localhost:3000
echo.
echo Tutup jendela backend secara manual jika sudah selesai.
echo.

set NODE_ENV=production
start "Simulasi Chat - Backend" /D "%~dp0backend" cmd /k "set NODE_ENV=production&& npm start"

timeout /t 2 /nobreak >nul

cd /d "%~dp0frontend"
set NODE_ENV=production
call npm start
endlocal
exit /b 0

:Failed
echo.
echo Build atau npm install gagal. Periksa pesan di atas, koneksi internet, dan coba lagi.
echo.
pause
endlocal
exit /b 1
