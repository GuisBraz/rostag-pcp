<#
  Leitura das OPs do Protheus para o PCP (só leitura). Chamado pelo servidor
  do PCP a cada poucos minutos; devolve JSON na saída padrão:
    { ok, ops: [...], operacoes: [...], excluidas: [...] }

  Lê de <dados>\protheus.json: servidor, banco, empresa, filial, desde,
  usuario, senha (criptografada pelo Windows, DPAPI da máquina), e os
  recursos (maquinas / terceiros). Só OPs da filial, emitidas desde a data,
  que passam por algum recurso da lista. Nada de pedidos, valores ou clientes.
  Conexão em modo somente leitura; só SELECT.
#>
param([Parameter(Mandatory = $true)][string]$Config)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Data
Add-Type -AssemblyName System.Security

function Falhar($msg) { @{ ok = $false; erro = [string]$msg } | ConvertTo-Json -Compress; exit 1 }
try {
  $c = Get-Content -Raw -Encoding UTF8 $Config | ConvertFrom-Json
  foreach ($k in 'servidor', 'banco', 'usuario', 'senha') { if (-not $c.$k) { Falhar ('configuração sem ' + $k) } }
  $E = if ($c.empresa) { [string]$c.empresa } else { '010' }
  $F = if ($c.filial) { [string]$c.filial } else { '01' }
  $D = if ($c.desde) { [string]$c.desde } else { '20261101' }
  if ($E -notmatch '^\w{3}$' -or $F -notmatch '^\w{2}$' -or $D -notmatch '^\d{8}$') { Falhar 'empresa, filial ou data inválida' }
  $cods = @(); foreach ($g in 'maquinas', 'terceiros') { if ($c.$g) { $c.$g.PSObject.Properties | ForEach-Object { $cods += [string]$_.Name } } }
  $cods = $cods | Where-Object { $_ -match '^\w{1,6}$' } | Sort-Object -Unique
  if (-not $cods) { Falhar 'nenhum recurso configurado' }
  $lista = ($cods | ForEach-Object { "'" + $_ + "'" }) -join ','

  # senha: guardada com a proteção do Windows (só esta máquina abre)
  $bytes = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String([string]$c.senha), $null, 'LocalMachine')
  $senha = New-Object System.Security.SecureString
  foreach ($ch in [Text.Encoding]::UTF8.GetString($bytes).ToCharArray()) { $senha.AppendChar($ch) }
  [Array]::Clear($bytes, 0, $bytes.Length)
  $senha.MakeReadOnly()
  $cred = New-Object System.Data.SqlClient.SqlCredential([string]$c.usuario, $senha)

  $cs = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
  $cs['Data Source'] = [string]$c.servidor; $cs['Initial Catalog'] = [string]$c.banco; $cs['ApplicationIntent'] = 'ReadOnly'
  $cs['Application Name'] = 'ROSTAG PCP (leitura de OPs)'; $cs['Encrypt'] = $true; $cs['TrustServerCertificate'] = $true; $cs['Connect Timeout'] = 30
  $con = New-Object System.Data.SqlClient.SqlConnection($cs.ConnectionString, $cred)
  $con.Open()

  function Consultar([string]$sql) {
    if ($sql -notmatch '^\s*(SELECT|WITH)\s') { throw 'só consultas de leitura' }
    $cmd = $con.CreateCommand(); $cmd.CommandText = $sql; $cmd.CommandTimeout = 120
    [void]$cmd.Parameters.AddWithValue('@f', $F); [void]$cmd.Parameters.AddWithValue('@d', $D)
    $rd = $cmd.ExecuteReader()
    $l = New-Object System.Collections.Generic.List[object]
    while ($rd.Read()) { $o = [ordered]@{}; for ($i = 0; $i -lt $rd.FieldCount; $i++) { $v = $rd.GetValue($i); if ($v -is [DBNull]) { $v = $null } elseif ($v -is [string]) { $v = $v.TrimEnd() }; $o[$rd.GetName($i)] = $v }; $l.Add($o) }
    $rd.Close(); return ,$l
  }
  $C2 = 'SC2' + $E; $G2 = 'SG2' + $E; $B1 = 'SB1' + $E
  $rot = "CASE WHEN c.C2_ROTEIRO <> ' ' THEN c.C2_ROTEIRO ELSE '01' END"
  $base = "FROM " + $C2 + " c WHERE c.D_E_L_E_T_ = ' ' AND c.C2_FILIAL = @f AND c.C2_EMISSAO >= @d " +
    "AND EXISTS (SELECT 1 FROM " + $G2 + " g WHERE g.D_E_L_E_T_ = ' ' AND g.G2_FILIAL = c.C2_FILIAL AND g.G2_PRODUTO = c.C2_PRODUTO AND g.G2_CODIGO = " + $rot + " AND g.G2_RECURSO IN (" + $lista + "))"

  $ops = Consultar ("SELECT c.C2_NUM + c.C2_ITEM + c.C2_SEQUEN AS op, c.C2_PRODUTO AS produto, c.C2_QUANT AS qtd, c.C2_UM AS um, c.C2_EMISSAO AS emissao, " +
    "c.C2_DATPRI AS datpri, c.C2_DATPRF AS datprf, c.C2_DATRF AS datrf, c.C2_CLVL AS clvl, b.B1_DESC AS [desc], b.B1_ESPECIF AS especif " +
    "FROM " + $C2 + " c LEFT JOIN " + $B1 + " b ON b.D_E_L_E_T_ = ' ' AND b.B1_COD = c.C2_PRODUTO " +
    "WHERE c.R_E_C_N_O_ IN (SELECT c.R_E_C_N_O_ " + $base + ")")
  $operacoes = Consultar ("SELECT c.C2_NUM + c.C2_ITEM + c.C2_SEQUEN AS op, g.G2_OPERAC AS operac, g.G2_RECURSO AS recurso, g.G2_TEMPAD AS tempad, " +
    "g.G2_LOTEPAD AS lotepad, g.G2_SETUP AS setup, g.G2_TPOPER AS tpoper " +
    "FROM " + $C2 + " c JOIN " + $G2 + " g ON g.D_E_L_E_T_ = ' ' AND g.G2_FILIAL = c.C2_FILIAL AND g.G2_PRODUTO = c.C2_PRODUTO AND g.G2_CODIGO = " + $rot + " " +
    "WHERE c.D_E_L_E_T_ = ' ' AND c.C2_FILIAL = @f AND c.C2_EMISSAO >= @d AND g.G2_RECURSO IN (" + $lista + ")")
  # apagadas no Protheus (e sem outra com o mesmo número ativa)
  $exc = Consultar ("SELECT DISTINCT c.C2_NUM + c.C2_ITEM + c.C2_SEQUEN AS op FROM " + $C2 + " c WHERE c.D_E_L_E_T_ = '*' AND c.C2_FILIAL = @f AND c.C2_EMISSAO >= @d " +
    "AND NOT EXISTS (SELECT 1 FROM " + $C2 + " a WHERE a.D_E_L_E_T_ = ' ' AND a.C2_FILIAL = c.C2_FILIAL AND a.C2_NUM = c.C2_NUM AND a.C2_ITEM = c.C2_ITEM AND a.C2_SEQUEN = c.C2_SEQUEN)")
  $con.Close()
  [ordered]@{ ok = $true; lidaEm = (Get-Date -Format 's'); ops = $ops; operacoes = $operacoes; excluidas = @($exc | ForEach-Object { $_.op }) } | ConvertTo-Json -Depth 5 -Compress
} catch {
  Falhar $_.Exception.Message
}
