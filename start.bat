@echo off
chcp 65001 >nul
title El Camino - serveur
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js n'est pas installe. Telechargez-le sur https://nodejs.org puis relancez ce fichier.
  pause
  exit /b 1
)
echo.
echo   El Camino demarre sur http://localhost:3000
echo   Espace admin : http://localhost:3000/admin/
echo   Fermez cette fenetre pour arreter le site.
echo.
start "" /min cmd /c "ping -n 3 127.0.0.1 >nul & start http://localhost:3000"
node server.js
pause
