<#
  2ª leitura do Protheus (só leitura): commessa (C2_CLVL), produto e
  descrições, roteiro e a divisão das OPs entre Carga Fábrica e Carga
  Máquina pelos recursos. Filial 01, OPs emitidas desde a data.

  Lê: códigos de classe de valor (commessa) com contagens, o formato do
  código de produto e algumas descrições de peça, as colunas de descrição do
  produto (SB1/SB5), as colunas de apontamento (SH6), um roteiro de exemplo
  e contagens. Não lê pedidos, valores nem clientes.

  Uso: powershell -ExecutionPolicy Bypass -File reconhecer2.ps1 -Servidor "IP,porta" -Banco "NOME"
  (usuário e senha são pedidos na tela)
#>
param(
  [Parameter(Mandatory = $true)][string]$Servidor,
  [Parameter(Mandatory = $true)][string]$Banco,
  [string]$Usuario = '',
  [string]$Empresa = '010',
  [string]$Filial = '01',
  [string]$Desde = '20261101',
  [string]$Saida = 'C:\ROSTAG PCP\protheus\estrutura2.txt'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Data
if ($Desde -notmatch '^\d{8}$' -or $Empresa -notmatch '^\w{3}$' -or $Filial -notmatch '^\w{2}$') { throw 'parâmetros inválidos' }

# Recursos que entram na Carga Máquina (planilha RECURSOS PROTHEUS X CARGA MAQUINA)
$MAQ = @('000300','000301','000302','000303','000307','000309','000310','000311','000315','000350','000353','000354','000523','000524',
  '000556','000557','000558','000559','000563','000565','000566','000569','000570','000574','000575','000576','000578','000579',
  '000594','000595','000597','000598','000603','000604','00171')
$TERC = @('000600','000601','000602')
$lista = { param($a) ($a | ForEach-Object { "'" + $_ + "'" }) -join ',' }

while (-not $Usuario.Trim()) { $Usuario = Read-Host 'Usuário do SQL do Protheus' }
$Usuario = $Usuario.Trim()
$senha = Read-Host -AsSecureString ('Senha do usuário ' + $Usuario)
$senha.MakeReadOnly()
$cred = New-Object System.Data.SqlClient.SqlCredential($Usuario, $senha)
$cs = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
$cs['Data Source'] = $Servidor; $cs['Initial Catalog'] = $Banco; $cs['ApplicationIntent'] = 'ReadOnly'
$cs['Application Name'] = 'ROSTAG PCP - reconhecimento 2 (leitura)'; $cs['Encrypt'] = $true; $cs['TrustServerCertificate'] = $true; $cs['Connect Timeout'] = 20
$con = New-Object System.Data.SqlClient.SqlConnection($cs.ConnectionString, $cred)
$con.Open()

function Consultar([string]$sql, [hashtable]$par) {
  if ($sql -notmatch '^\s*(SELECT|WITH)\s') { throw 'só consultas de leitura' }
  $cmd = $con.CreateCommand(); $cmd.CommandText = $sql; $cmd.CommandTimeout = 180
  if ($par) { foreach ($k in $par.Keys) { [void]$cmd.Parameters.AddWithValue($k, $par[$k]) } }
  $t = New-Object System.Data.DataTable; $t.Load($cmd.ExecuteReader()); return ,$t
}
$out = New-Object System.Collections.Generic.List[string]
function Linha($s) { $out.Add([string]$s) }
function Tabela($t) { if ($t.Rows.Count -eq 0) { Linha '  (nada)'; return }; ($t | Format-Table -AutoSize | Out-String -Width 400).TrimEnd() -split "`r?`n" | ForEach-Object { Linha ('  ' + $_) } }
function Secao($titulo, $sql, $par) { Linha ''; Linha ('== ' + $titulo); try { Tabela (Consultar $sql $par) } catch { Linha ('  (erro: ' + $_.Exception.Message + ')') } }

$E = $Empresa; $C2 = 'SC2' + $E
$P = @{ '@d' = $Desde; '@f' = $Filial }
$BASE = "FROM " + $C2 + " c WHERE c.D_E_L_E_T_ = ' ' AND c.C2_FILIAL = @f AND c.C2_EMISSAO >= @d"
Linha ('2ª leitura do Protheus - ' + (Get-Date -Format 'dd/MM/yyyy HH:mm') + ' - filial ' + $Filial + ', desde ' + $Desde)

Secao 'OPs por tipo (C2_TPOP: F = firme, P = prevista)' ("SELECT c.C2_TPOP AS tipo, COUNT(*) AS ops " + $BASE + " GROUP BY c.C2_TPOP") $P
Secao 'Commessa (C2_CLVL): códigos e quantas OPs em cada' ("SELECT c.C2_CLVL AS clvl, LEN(RTRIM(c.C2_CLVL)) AS tam, COUNT(*) AS ops " + $BASE + " GROUP BY c.C2_CLVL ORDER BY COUNT(*) DESC") $P
Secao 'Colunas de descrição do produto (SB1 / SB5)' ("SELECT TABLE_NAME AS tabela, COLUMN_NAME AS campo, DATA_TYPE AS tipo, CHARACTER_MAXIMUM_LENGTH AS tam FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME IN ('SB1" + $E + "','SB5" + $E + "') AND (COLUMN_NAME LIKE '%DESC%' OR COLUMN_NAME LIKE '%ESPEC%' OR COLUMN_NAME LIKE '%CEME%' OR COLUMN_NAME LIKE '%DESEN%' OR COLUMN_NAME LIKE '%REF%') ORDER BY TABLE_NAME, ORDINAL_POSITION") $null
Secao 'Exemplos: número da OP, produto e descrição (5 OPs)' ("SELECT TOP 5 c.C2_NUM + c.C2_ITEM + c.C2_SEQUEN AS op, c.C2_PRODUTO AS produto, RTRIM(b.B1_DESC) AS descricao, c.C2_QUANT AS qtd, c.C2_UM AS um, c.C2_DATPRI AS ini, c.C2_DATPRF AS fim FROM " + $C2 + " c LEFT JOIN SB1" + $E + " b ON b.D_E_L_E_T_ = ' ' AND b.B1_COD = c.C2_PRODUTO WHERE c.D_E_L_E_T_ = ' ' AND c.C2_FILIAL = @f AND c.C2_EMISSAO >= @d ORDER BY c.C2_EMISSAO DESC") $P
Secao 'Filial da SB1 e SG2 (compartilhadas ou por filial)' ("SELECT 'SB1' AS tabela, B1_FILIAL AS filial, COUNT(*) AS linhas FROM SB1" + $E + " WHERE D_E_L_E_T_ = ' ' GROUP BY B1_FILIAL UNION ALL SELECT 'SG2', G2_FILIAL, COUNT(*) FROM SG2" + $E + " WHERE D_E_L_E_T_ = ' ' GROUP BY G2_FILIAL") $null
Secao 'Roteiro de exemplo (uma OP recente sem terceiros)' ("SELECT TOP 20 g.G2_OPERAC AS oper, g.G2_RECURSO AS recurso, RTRIM(g.G2_DESCRI) AS descricao, g.G2_TEMPAD AS tempad, g.G2_LOTEPAD AS lotepad, g.G2_SETUP AS setup, g.G2_TPOPER AS tpoper, x.C2_QUANT AS qtd_op " +
  "FROM (SELECT TOP 1 c.C2_FILIAL, c.C2_PRODUTO, c.C2_QUANT, CASE WHEN c.C2_ROTEIRO <> ' ' THEN c.C2_ROTEIRO ELSE '01' END AS rot " + $BASE +
  " AND EXISTS (SELECT 1 FROM SG2" + $E + " g2 WHERE g2.D_E_L_E_T_ = ' ' AND g2.G2_PRODUTO = c.C2_PRODUTO AND g2.G2_RECURSO IN (" + (& $lista $MAQ) + "))" +
  " AND NOT EXISTS (SELECT 1 FROM SG2" + $E + " g3 WHERE g3.D_E_L_E_T_ = ' ' AND g3.G2_PRODUTO = c.C2_PRODUTO AND g3.G2_RECURSO IN (" + (& $lista $TERC) + ")) ORDER BY c.C2_EMISSAO DESC) x " +
  "JOIN SG2" + $E + " g ON g.D_E_L_E_T_ = ' ' AND g.G2_PRODUTO = x.C2_PRODUTO AND g.G2_CODIGO = x.rot ORDER BY g.G2_OPERAC") $P

# Divisão das OPs pelos recursos do roteiro (roteiro da OP ou o 01)
$div = "WITH ops AS (SELECT c.C2_NUM + c.C2_ITEM + c.C2_SEQUEN AS op, c.C2_PRODUTO, CASE WHEN c.C2_ROTEIRO <> ' ' THEN c.C2_ROTEIRO ELSE '01' END AS rot " + $BASE + "), " +
  "r AS (SELECT o.op, MAX(CASE WHEN g.G2_RECURSO IN (" + (& $lista $TERC) + ") THEN 1 ELSE 0 END) AS terc, MAX(CASE WHEN g.G2_RECURSO IN (" + (& $lista $MAQ) + ") THEN 1 ELSE 0 END) AS maq, MAX(CASE WHEN g.G2_RECURSO IS NULL THEN 0 ELSE 1 END) AS tem " +
  "FROM ops o LEFT JOIN SG2" + $E + " g ON g.D_E_L_E_T_ = ' ' AND g.G2_PRODUTO = o.C2_PRODUTO AND g.G2_CODIGO = o.rot GROUP BY o.op) " +
  "SELECT SUM(CASE WHEN terc = 1 THEN 1 ELSE 0 END) AS carga_fabrica, SUM(CASE WHEN terc = 0 AND maq = 1 THEN 1 ELSE 0 END) AS carga_maquina, " +
  "SUM(CASE WHEN terc = 0 AND maq = 0 AND tem = 1 THEN 1 ELSE 0 END) AS sem_maquina, SUM(CASE WHEN tem = 0 THEN 1 ELSE 0 END) AS sem_roteiro, COUNT(*) AS total FROM r"
Secao 'Divisão das OPs (filial, desde a data)' $div $P
Secao 'Operações de máquina por recurso (OPs sem terceiros)' ("WITH ops AS (SELECT c.C2_PRODUTO, CASE WHEN c.C2_ROTEIRO <> ' ' THEN c.C2_ROTEIRO ELSE '01' END AS rot " + $BASE +
  " AND NOT EXISTS (SELECT 1 FROM SG2" + $E + " g3 WHERE g3.D_E_L_E_T_ = ' ' AND g3.G2_PRODUTO = c.C2_PRODUTO AND g3.G2_RECURSO IN (" + (& $lista $TERC) + "))) " +
  "SELECT g.G2_RECURSO AS recurso, COUNT(*) AS operacoes FROM ops o JOIN SG2" + $E + " g ON g.D_E_L_E_T_ = ' ' AND g.G2_PRODUTO = o.C2_PRODUTO AND g.G2_CODIGO = o.rot WHERE g.G2_RECURSO IN (" + (& $lista $MAQ) + ") GROUP BY g.G2_RECURSO ORDER BY g.G2_RECURSO") $P
Secao 'Colunas do apontamento de produção (SH6)' ("SELECT COLUMN_NAME AS campo, DATA_TYPE AS tipo, CHARACTER_MAXIMUM_LENGTH AS tam FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = 'SH6" + $E + "' ORDER BY ORDINAL_POSITION") $null

$con.Close()
New-Item -ItemType Directory -Force -Path (Split-Path $Saida) | Out-Null
$out | Out-File -FilePath $Saida -Encoding utf8
''
'Pronto. Resultado em: ' + $Saida
