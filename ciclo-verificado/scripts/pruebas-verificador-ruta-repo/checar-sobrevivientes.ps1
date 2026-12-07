$patrones = @('ciclo-procesos-','*.procesos*.mjs*','ciclo-test-*','*agy-falso*','*claude-falso*','*opencode-falso*','*agy-espia*','*prueba-con-hijo*')
$procs = Get-CimInstance Win32_Process | Where-Object {
  $c = $_.CommandLine
  if (-not $c) { return $false }
  foreach ($p in $patrones) { if ($c -like $p) { return $true } }
  return $false
}
if (-not $procs) {
  Write-Output 'SOBREVIVIENTES: 0'
} else {
  Write-Output "SOBREVIVIENTES: $($procs.Count)"
  $procs | ForEach-Object { Write-Output ("PID {0} {1} :: {2}" -f $_.ProcessId, $_.Name, $_.CommandLine) }
}
