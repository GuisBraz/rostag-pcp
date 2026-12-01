<#
  Assistente da leitura do Protheus (rodar como Administrador, uma vez, e de
  novo quando a senha do SQL mudar).

  Pede o usuário e a senha do SQL na tela, testa a conexão (só leitura) e
  grava <dados>\protheus.json com a senha criptografada pelo Windows (DPAPI
  da máquina: o arquivo copiado para outro PC não abre). Os recursos
  (máquinas da Carga Máquina e terceiros da Carga Fábrica) vêm de
  -Recursos (JSON) ou ficam os que já estavam no arquivo.

  Uso (PowerShell como Administrador):
    powershell -ExecutionPolicy Bypass -File configurar.ps1 -Servidor "IP,porta" -Banco "NOME" -Recursos "C:\ROSTAG PCP\protheus\recursos.json"
#>
param(
  [string]$Servidor = '',
  [string]$Banco = '',
  [string]$Empresa = '010',
  [string]$Filial = '01',
  [string]$Desde = '20261101',
  [string]$Recursos = '',
  [string]$Dados = 'C:\ROSTAG PCP\dados'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Data
Add-Type -AssemblyName System.Security
$arq = Join-Path $Dados 'protheus.json'
$atual = if (Test-Path $arq) { Get-Content -Raw -Encoding UTF8 $arq | ConvertFrom-Json } else { $null }
if (-not $Servidor -and $atual) { $Servidor = $atual.servidor }
if (-not $Banco -and $atual) { $Banco = $atual.banco }
if (-not $Servidor -or -not $Banco) { throw 'Informe -Servidor e -Banco.' }
if ($Empresa -notmatch '^\w{3}$' -or $Filial -notmatch '^\w{2}$' -or $Desde -notmatch '^\d{8}$') { throw 'empresa, filial ou data inválida' }

$maquinas = $null; $terceiros = $null
if ($Recursos) { $r = Get-Content -Raw -Encoding UTF8 $Recursos | ConvertFrom-Json; $maquinas = $r.maquinas; $terceiros = $r.terceiros }
elseif ($atual) { $maquinas = $atual.maquinas; $terceiros = $atual.terceiros }
if (-not $maquinas -or -not $terceiros) { throw 'Sem a lista de recursos: use -Recursos.' }

$usuario = ''
while (-not $usuario.Trim()) { $usuario = Read-Host ('Usuário do SQL do Protheus' + $(if ($atual -and $atual.usuario) { ' [' + $atual.usuario + ']' } else { '' })); if (-not $usuario -and $atual) { $usuario = [string]$atual.usuario } }
$usuario = $usuario.Trim()
$seg = Read-Host -AsSecureString ('Senha do usuário ' + $usuario)

# testa a conexão antes de gravar
$seg.MakeReadOnly()
$cs = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
$cs['Data Source'] = $Servidor; $cs['Initial Catalog'] = $Banco; $cs['ApplicationIntent'] = 'ReadOnly'; $cs['Encrypt'] = $true; $cs['TrustServerCertificate'] = $true; $cs['Connect Timeout'] = 20
$con = New-Object System.Data.SqlClient.SqlConnection($cs.ConnectionString, (New-Object System.Data.SqlClient.SqlCredential($usuario, $seg)))
$con.Open(); $con.Close()
'Conexão ok.'

# criptografa a senha com a proteção do Windows desta máquina
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($seg)
try { $bytes = [Text.Encoding]::UTF8.GetBytes([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
$prot = [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($bytes, $null, 'LocalMachine'))
[Array]::Clear($bytes, 0, $bytes.Length)

$cfg = [ordered]@{
  servidor = $Servidor; banco = $Banco; empresa = $Empresa; filial = $Filial; desde = $Desde
  usuario = $usuario; senha = $prot; intervaloMin = $(if ($atual -and $atual.intervaloMin) { $atual.intervaloMin } else { 5 })
  maquinas = $maquinas; terceiros = $terceiros
}
New-Item -ItemType Directory -Force -Path $Dados | Out-Null
$cfg | ConvertTo-Json -Depth 4 | Out-File -FilePath $arq -Encoding utf8
& icacls $arq /reset | Out-Null
'Gravado: ' + $arq + ' (a senha está criptografada). O servidor do PCP passa a ler o Protheus em até 1 minuto.'
