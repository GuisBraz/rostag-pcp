# ROSTAG PCP - instala ou atualiza o servidor neste PC (rodar como Administrador).
#
#   powershell -ExecutionPolicy Bypass -File servidor\implantar.ps1
#
# O que faz (pode rodar quantas vezes quiser):
#   1. copia o site + servidor desta pasta para C:\ROSTAG PCP\producao
#      (a versao anterior fica em producao-anterior)
#   2. garante a pasta de dados (C:\ROSTAG PCP\dados) so para o servico e administradores
#   3. garante a tarefa agendada "ROSTAG PCP Servidor" (liga com o Windows,
#      conta LOCAL SERVICE, sem janela, funciona com o PC bloqueado)
#   4. garante a regra do firewall (porta 8090, so rede do dominio/privada)
#   5. reinicia e confere se subiu; se nao subir, volta para a versao anterior
param(
  [string]$Base = 'C:\ROSTAG PCP',
  [int]$Porta = 8090
)
$ErrorActionPreference = 'Stop'
$Origem = Split-Path -Parent $PSScriptRoot
$Producao = Join-Path $Base 'producao'
$Nova = Join-Path $Base 'producao-nova'
$Anterior = Join-Path $Base 'producao-anterior'
$Dados = Join-Path $Base 'dados'
$Tarefa = 'ROSTAG PCP Servidor'
$Node = 'C:\Program Files\nodejs\node.exe'

function Passo($t) { Write-Host ''; Write-Host "== $t" -ForegroundColor Cyan }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Rode como Administrador.' }
if (-not (Test-Path $Node)) { throw "Node.js nao encontrado em $Node" }

Passo 'Conferindo a versao nova (testes)'
Push-Location $Origem
try {
  & $Node --test 'tests/*.test.js' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Testes do site falharam: nada foi alterado.' }
  & $Node --import ./tests/servidor/redirecionar.mjs --test tests/regras/firestore.test.js 'tests/servidor/*.test.js' | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Testes do servidor falharam: nada foi alterado.' }
  & $Node scripts/verificar.mjs | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Verificacao do site falhou: nada foi alterado.' }
} finally { Pop-Location }
Write-Host 'ok'

Passo 'Copiando a versao nova'
if (Test-Path $Nova) { Remove-Item -Recurse -Force $Nova }
New-Item -ItemType Directory -Force $Nova | Out-Null
foreach ($d in 'css', 'js', 'img', 'vendor', 'servidor') {
  robocopy (Join-Path $Origem $d) (Join-Path $Nova $d) /E /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Falha ao copiar $d" }
}
foreach ($f in 'index.html', 'manifest.json', 'sw.js', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-512-maskable.png', 'package.json') {
  Copy-Item (Join-Path $Origem $f) $Nova
}
Write-Host 'ok'

Passo 'Pasta de dados'
New-Item -ItemType Directory -Force $Dados, (Join-Path $Dados 'logs'), (Join-Path $Dados 'backups') | Out-Null
# so SYSTEM, Administradores e LOCAL SERVICE (o servico); usuarios comuns nao leem o banco
# permissao so na pasta de cima; o conteudo herda dela (marcas OI/CI nao valem em arquivo)
icacls $Dados /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)M' /Q | Out-Null
if (Get-ChildItem $Dados) { icacls (Join-Path $Dados '*') /reset /T /C /Q | Out-Null }
Write-Host $Dados

Passo 'Parando o servidor (se estiver rodando)'
if (Get-ScheduledTask -TaskName $Tarefa -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $Tarefa -ErrorAction SilentlyContinue }
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like "*$Producao\servidor\index.mjs*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2

Passo 'Trocando a versao'
if (Test-Path $Anterior) { Remove-Item -Recurse -Force $Anterior }
if (Test-Path $Producao) { Rename-Item $Producao $Anterior }
Rename-Item $Nova $Producao
# programa: so administradores e SYSTEM alteram; o servico e os usuarios so leem
icacls $Producao /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)RX' '*S-1-5-32-545:(OI)(CI)RX' /Q | Out-Null
icacls (Join-Path $Producao '*') /reset /T /C /Q | Out-Null
Write-Host $Producao

Passo 'Tarefa agendada'
# aspas por fora de tudo: com mais de duas aspas, o cmd /c tira a primeira e a ultima
$acao = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument ('/c ""' + (Join-Path $Producao 'servidor\rodar.cmd') + '" "' + $Dados + '" ' + $Porta + '"') -WorkingDirectory $Producao
$gatilho = New-ScheduledTaskTrigger -AtStartup
# nome da conta LOCAL SERVICE no idioma do Windows (pt-BR: AUTORIDADE NT\SERVICO LOCAL), a partir do SID fixo
$servicoLocal = (New-Object System.Security.Principal.SecurityIdentifier('S-1-5-19')).Translate([System.Security.Principal.NTAccount]).Value
$conta = New-ScheduledTaskPrincipal -UserId $servicoLocal -LogonType ServiceAccount -RunLevel Limited
$config = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName $Tarefa -Action $acao -Trigger $gatilho -Principal $conta -Settings $config `
  -Description 'Servidor do ROSTAG PCP (site + banco) na rede interna. Ver C:\ROSTAG PCP\producao\servidor.' -Force | Out-Null
Write-Host $Tarefa

Passo 'Firewall'
$regra = "ROSTAG PCP (porta $Porta)"
if (-not (Get-NetFirewallRule -DisplayName $regra -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName $regra -Direction Inbound -Protocol TCP -LocalPort $Porta -Action Allow -Profile Domain, Private | Out-Null
}
Write-Host $regra

Passo 'Ligando e conferindo'
Start-ScheduledTask -TaskName $Tarefa
$ok = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 1
  try { $r = Invoke-WebRequest "http://127.0.0.1:$Porta/api/situacao" -UseBasicParsing -TimeoutSec 3; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch { }
}
if (-not $ok) {
  Write-Host 'O servidor novo NAO subiu. Voltando para a versao anterior...' -ForegroundColor Red
  Stop-ScheduledTask -TaskName $Tarefa -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like "*$Producao\servidor\index.mjs*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  if (Test-Path $Anterior) {
    Rename-Item $Producao (Join-Path $Base ('producao-falhou-' + (Get-Date -Format 'yyyyMMdd-HHmmss')))
    Rename-Item $Anterior $Producao
    Start-ScheduledTask -TaskName $Tarefa
  }
  throw "Falhou. Veja $Dados\logs"
}
Write-Host ($r.Content)
Write-Host ''
Write-Host "No ar: http://$($env:COMPUTERNAME):$Porta" -ForegroundColor Green
