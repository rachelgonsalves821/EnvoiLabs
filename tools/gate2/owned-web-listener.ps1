function Test-Gate2OwnedWebListener {
  param([object[]]$Connections, [int]$ExpectedPid)
  if ($ExpectedPid -le 0 -or $Connections.Count -eq 0) { return $false }
  foreach ($connection in $Connections) {
    if ($connection.LocalAddress -ne '127.0.0.1' -or
        [int]$connection.LocalPort -ne 3100 -or
        [int]$connection.OwningProcess -ne $ExpectedPid) {
      return $false
    }
  }
  return $true
}
