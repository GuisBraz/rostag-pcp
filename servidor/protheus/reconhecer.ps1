<#
  Reconhecimento da ESTRUTURA do banco do Protheus (só leitura).

  Lê apenas: nomes de tabelas e colunas, o dicionário (SX3: título e
  descrição dos campos), os recursos de terceiros 000600/000601/000602 e a
  lista de recursos (código e nome, para ligar às máquinas), e CONTAGENS de
  OPs. Não lê pedidos, valores, clientes nem o conteúdo das OPs.

  A senha é pedida na tela (não aparece, não é gravada em lugar nenhum) e a
  conexão abre em modo somente leitura; só há SELECT neste arquivo.

  Uso (PowerShell comum):
    powershell -ExecutionPolicy Bypass -File reconhecer.ps1 -Servidor "IP,porta" -Banco "NOME"
  (usuário e senha são pedidos na tela)
  Resultado: C:\ROSTAG PCP\protheus\estrutura.txt
#>
param(
  [Parameter(Mandatory = $true)][string]$Servidor,
  [Parameter(Mandatory = $true)][string]$Banco,
  [string]$Usuario = '',            # vazio = pede na tela
  [string]$Empresa = '',            # sufixo das tabelas (ex.: 010); vazio = descobre
  [string]$Desde = '20261101',      # OPs emitidas a partir de (AAAAMMDD)
  [string]$Saida = 'C:\ROSTAG PCP\protheus\estrutura.txt'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Data

if ($Desde -notmatch '^\d{8}$') { throw 'Use -Desde no formato AAAAMMDD.' }
if ($Empresa -and $Empresa -notmatch '^\w{3}$') { throw 'Use -Empresa com 3 caracteres (ex.: 010).' }

while (-not $Usuario.Trim()) { $Usuario = Read-Host 'Usuário do SQL do Protheus' }
$Usuario = $Usuario.Trim()
$senha = Read-Host -AsSecureString ('Senha do usuário ' + $Usuario)
$senha.MakeReadOnly()
$cred = New-Object System.Data.SqlClient.SqlCredential($Usuario, $senha)

$cs = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
$cs['Data Source'] = $Servidor
$cs['Initial Catalog'] = $Banco
$cs['ApplicationIntent'] = 'ReadOnly'
$cs['Application Name'] = 'ROSTAG PCP - reconhecimento (leitura)'
$cs['Encrypt'] = $true
$cs['TrustServerCertificate'] = $true
$cs['Connect Timeout'] = 20

$con = New-Object System.Data.SqlClient.SqlConnection($cs.ConnectionString, $cred)
$con.Open()

# Só SELECT: qualquer outro comando é recusado aqui mesmo.
function Consultar([string]$sql, [hashtable]$par) {
  if ($sql -notmatch '^\s*(SELECT|WITH)\s') { throw 'só consultas de leitura' }
  $cmd = $con.CreateCommand()
  $cmd.CommandText = $sql
  $cmd.CommandTimeout = 120
  if ($par) { foreach ($k in $par.Keys) { [void]$cmd.Parameters.AddWithValue($k, $par[$k]) } }
  $t = New-Object System.Data.DataTable
  $t.Load($cmd.ExecuteReader())
  return ,$t
}
$out = New-Object System.Collections.Generic.List[string]
function Linha($s) { $out.Add([string]$s) }
function Tabela($t) { if ($t.Rows.Count -eq 0) { Linha '  (nada)'; return }; ($t | Format-Table -AutoSize | Out-String -Width 400).TrimEnd() -split "`r?`n" | ForEach-Object { Linha ('  ' + $_) } }

Linha ('Reconhecimento do Protheus - ' + (Get-Date -Format 'dd/MM/yyyy HH:mm'))
Linha ('Banco: ' + $Banco)
$v = Consultar "SELECT CAST(SERVERPROPERTY('ProductVersion') AS varchar(40)) AS versao, CAST(SERVERPROPERTY('Edition') AS varchar(80)) AS edicao, CAST(IS_MEMBER('db_datawriter') AS int) AS pode_gravar_dbw, CAST(IS_ROLEMEMBER('db_owner') AS int) AS dono" $null
Linha '== SQL Server e permissões do usuário'
Tabela $v

# Empresas: sufixos das tabelas SC2
$sc2 = Consultar "SELECT name FROM sys.tables WHERE name LIKE 'SC2___' ORDER BY name" $null
Linha ''; Linha '== Tabelas de OP (SC2) por empresa'
Tabela $sc2
if (-not $Empresa) { if ($sc2.Rows.Count -eq 0) { throw 'nenhuma tabela SC2 encontrada' }; $Empresa = ([string]$sc2.Rows[0].name).Substring(3) }
Linha ('Empresa usada: ' + $Empresa)
$E = $Empresa

# Tabelas de interesse que existem
$alvos = @('SC2','SG2','SH1','SB1','SHY','SH8','SH6','SG1','SX3','SX2','SC6')
$nomes = ($alvos | ForEach-Object { "'" + $_ + $E + "'" }) -join ','
$exist = Consultar ("SELECT t.name AS tabela, SUM(p.rows) AS linhas FROM sys.tables t JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0,1) WHERE t.name IN (" + $nomes + ") GROUP BY t.name ORDER BY t.name") $null
Linha ''; Linha '== Tabelas que existem (com o total de linhas)'
Tabela $exist
$tem = @{}; foreach ($r in $exist.Rows) { $tem[[string]$r.tabela] = $true }
$SX3 = 'SX3' + $E

# Colunas de cada tabela, com o título e a descrição do dicionário (SX3)
foreach ($a in @('SC2','SG2','SH1','SHY','SH8')) {
  $tab = $a + $E
  if (-not $tem[$tab]) { continue }
  Linha ''; Linha ('== Colunas de ' + $tab)
  if ($tem[$SX3]) {
    $c = Consultar ("SELECT c.COLUMN_NAME AS campo, c.DATA_TYPE AS tipo, c.CHARACTER_MAXIMUM_LENGTH AS tam, RTRIM(x.X3_TITULO) AS titulo, RTRIM(x.X3_DESCRIC) AS descricao " +
      "FROM INFORMATION_SCHEMA.COLUMNS c LEFT JOIN " + $SX3 + " x ON x.X3_CAMPO = c.COLUMN_NAME AND x.D_E_L_E_T_ = ' ' " +
      "WHERE c.TABLE_NAME = @t ORDER BY c.ORDINAL_POSITION") @{ '@t' = $tab }
  } else {
    $c = Consultar "SELECT COLUMN_NAME AS campo, DATA_TYPE AS tipo, CHARACTER_MAXIMUM_LENGTH AS tam FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = @t ORDER BY ORDINAL_POSITION" @{ '@t' = $tab }
  }
  Tabela $c
}
# SB1 é enorme: só os campos próprios (B1_X...) e os básicos que interessam
if ($tem['SB1' + $E]) {
  Linha ''; Linha ('== Campos de SB1' + $E + ' (básicos e próprios B1_X...)')
  $q = "SELECT c.COLUMN_NAME AS campo, c.CHARACTER_MAXIMUM_LENGTH AS tam" + $(if ($tem[$SX3]) { ", RTRIM(x.X3_TITULO) AS titulo, RTRIM(x.X3_DESCRIC) AS descricao" } else { "" }) +
    " FROM INFORMATION_SCHEMA.COLUMNS c" + $(if ($tem[$SX3]) { " LEFT JOIN " + $SX3 + " x ON x.X3_CAMPO = c.COLUMN_NAME AND x.D_E_L_E_T_ = ' '" } else { "" }) +
    " WHERE c.TABLE_NAME = @t AND (c.COLUMN_NAME LIKE 'B1[_]X%' OR c.COLUMN_NAME IN ('B1_COD','B1_DESC','B1_TIPO','B1_UM','B1_PESO','B1_OPERPAD','B1_GRUPO')) ORDER BY c.ORDINAL_POSITION"
  Tabela (Consultar $q @{ '@t' = ('SB1' + $E) })
}

# Recursos: os três de terceiros e a lista toda (código e nome, para virar máquina)
if ($tem['SH1' + $E]) {
  Linha ''; Linha '== Recursos de terceiros (000600, 000601, 000602)'
  Tabela (Consultar ("SELECT H1_FILIAL AS filial, H1_CODIGO AS codigo, RTRIM(H1_DESCRI) AS nome FROM SH1" + $E + " WHERE D_E_L_E_T_ = ' ' AND H1_CODIGO IN ('000600','000601','000602') ORDER BY H1_CODIGO") $null)
  Linha ''; Linha '== Todos os recursos (código e nome)'
  Tabela (Consultar ("SELECT H1_FILIAL AS filial, H1_CODIGO AS codigo, RTRIM(H1_DESCRI) AS nome FROM SH1" + $E + " WHERE D_E_L_E_T_ = ' ' ORDER BY H1_FILIAL, H1_CODIGO") $null)
}

# Contagens de OPs desde a data
$C2 = 'SC2' + $E
Linha ''; Linha ('== OPs emitidas desde ' + $Desde + ' (só contagens)')
Tabela (Consultar ("SELECT C2_FILIAL AS filial, COUNT(*) AS ops, MIN(C2_EMISSAO) AS primeira, MAX(C2_EMISSAO) AS ultima, SUM(CASE WHEN C2_DATRF <> ' ' THEN 1 ELSE 0 END) AS encerradas " +
  "FROM " + $C2 + " WHERE D_E_L_E_T_ = ' ' AND C2_EMISSAO >= @d GROUP BY C2_FILIAL ORDER BY C2_FILIAL") @{ '@d' = $Desde })

# Onde está o roteiro de cada OP: roteiro por OP (SHY) ou roteiro do produto (SG2)
if ($tem['SHY' + $E]) {
  Linha ''; Linha '== OPs desde a data com operações próprias na SHY (roteiro por OP)'
  Tabela (Consultar ("SELECT COUNT(DISTINCT C2_NUM + C2_ITEM + C2_SEQUEN) AS ops_com_shy FROM " + $C2 + " c JOIN SHY" + $E + " y ON y.D_E_L_E_T_ = ' ' AND y.HY_FILIAL = c.C2_FILIAL AND y.HY_OP = c.C2_NUM + c.C2_ITEM + c.C2_SEQUEN " +
    "WHERE c.D_E_L_E_T_ = ' ' AND c.C2_EMISSAO >= @d") @{ '@d' = $Desde })
}
if ($tem['SG2' + $E]) {
  Linha ''; Linha '== Pelo roteiro do produto (SG2): OPs desde a data com/sem os recursos de terceiros'
  $sql = "WITH ops AS (SELECT c.C2_FILIAL, c.C2_PRODUTO, CASE WHEN c.C2_ROTEIRO <> ' ' THEN c.C2_ROTEIRO ELSE '01' END AS rot FROM " + $C2 + " c WHERE c.D_E_L_E_T_ = ' ' AND c.C2_EMISSAO >= @d) " +
    "SELECT SUM(CASE WHEN t.terc = 1 THEN 1 ELSE 0 END) AS com_terceiros, SUM(CASE WHEN t.terc = 0 AND t.tem_rot = 1 THEN 1 ELSE 0 END) AS sem_terceiros, SUM(CASE WHEN t.tem_rot = 0 THEN 1 ELSE 0 END) AS sem_roteiro FROM (" +
    "SELECT o.C2_FILIAL, " +
    "MAX(CASE WHEN g.G2_RECURSO IN ('000600','000601','000602') THEN 1 ELSE 0 END) AS terc, MAX(CASE WHEN g.G2_RECURSO IS NULL THEN 0 ELSE 1 END) AS tem_rot " +
    "FROM ops o LEFT JOIN SG2" + $E + " g ON g.D_E_L_E_T_ = ' ' AND g.G2_PRODUTO = o.C2_PRODUTO AND g.G2_CODIGO = o.rot " +
    "GROUP BY o.C2_FILIAL, o.C2_PRODUTO, o.rot) t"
  try { Tabela (Consultar $sql @{ '@d' = $Desde }) } catch { Linha ('  (não deu para contar: ' + $_.Exception.Message + ')') }
}

# Campos próprios da Sofir na OP (C2_X...): podem guardar a commessa
Linha ''; Linha '== Campos próprios na OP (C2_X...) - quantos preenchidos desde a data'
$cx = Consultar "SELECT COLUMN_NAME AS campo FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = @t AND (COLUMN_NAME LIKE 'C2[_]X%' OR COLUMN_NAME IN ('C2_PEDIDO','C2_ITEMPV','C2_CC','C2_OBS')) ORDER BY ORDINAL_POSITION" @{ '@t' = $C2 }
foreach ($r in $cx.Rows) {
  $f = [string]$r.campo
  $n = Consultar ("SELECT COUNT(*) AS preenchidos FROM " + $C2 + " WHERE D_E_L_E_T_ = ' ' AND C2_EMISSAO >= @d AND " + $f + " IS NOT NULL AND CAST(" + $f + " AS varchar(200)) <> ' '") @{ '@d' = $Desde }
  Linha ('  ' + $f.PadRight(14) + ' preenchido em ' + $n.Rows[0].preenchidos + ' OPs')
}

$con.Close()
New-Item -ItemType Directory -Force -Path (Split-Path $Saida) | Out-Null
$out | Out-File -FilePath $Saida -Encoding utf8
''
'Pronto. Resultado (só estrutura e contagens) em: ' + $Saida
