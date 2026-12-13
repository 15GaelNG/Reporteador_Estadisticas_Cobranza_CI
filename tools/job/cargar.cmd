@echo off
rem Carga del Reporteador (la corre la tarea programada "Reporteador Estadisticas - carga").
rem Usa un node.exe propio en C: (el de fnm vive en D:, que a veces se desconecta).
setlocal
set "NODE=C:\Users\Ciudad Maderas\reporteador-datos\node\node.exe"
if not exist "%NODE%" set "NODE=node"
cd /d "%~dp0..\.."
"%NODE%" tools\job\cargar.cjs %* >> "tools\job\logs\ultima.log" 2>&1
