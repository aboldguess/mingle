@echo off
rem Mingle host tool for Windows. Run "mingle help".
where node >nul 2>nul || (echo Node.js 20+ is needed. Run scripts\setup-windows.ps1 & exit /b 1)
node "%~dp0scripts\mingle.mjs" %*
