@echo off
rem ROSTAG PCP - mantem o servidor no ar (chamado pela tarefa agendada).
rem Se o Node parar por qualquer motivo, sobe de novo em 5 segundos.
setlocal
set "AQUI=%~dp0"
set "DADOS=%~1"
if "%DADOS%"=="" set "DADOS=%AQUI%..\..\dados"
set "PORTA=%~2"
if "%PORTA%"=="" set "PORTA=8090"
if not exist "%DADOS%\logs" mkdir "%DADOS%\logs"
:loop
"C:\Program Files\nodejs\node.exe" "%AQUI%index.mjs" --porta %PORTA% --dados "%DADOS%" >> "%DADOS%\logs\saida.log" 2>&1
rem (ping em vez de timeout: timeout nao funciona sem console, como na tarefa agendada)
ping -n 6 127.0.0.1 >nul
goto loop
