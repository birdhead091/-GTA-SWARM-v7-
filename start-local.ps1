$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$env:SWARM_HOST = '127.0.0.1'
$env:PORT = '18110'
$url = "http://127.0.0.1:$env:PORT/"
$node = (Get-Command node.exe).Source
if ([int](& $node -p 'parseInt(process.versions.node)') -lt 22) { throw 'Node.js 22+ required' }

function Test-GameReady {
  try {
    if ((Invoke-RestMethod ($url + 'health') -TimeoutSec 2).ok -ne $true) { return $false }
    foreach ($file in 'index.html','js/main.js','js/net.js','js/story.js') {
      $response = Invoke-WebRequest ($url + $file) -UseBasicParsing -TimeoutSec 2
      if ((Get-FileHash -InputStream $response.RawContentStream).Hash -ne (Get-FileHash -LiteralPath (Join-Path $root $file)).Hash) { return $false }
    }
    return $true
  } catch { return $false }
}
if ([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains [int]$env:PORT) {
  if (Test-GameReady) { Start-Process $url; exit 0 }
}
$server = Start-Process $node -ArgumentList 'server.js' -WorkingDirectory $root -PassThru -WindowStyle Hidden
try {
  for ($i=0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 200
    if ($server.HasExited) { throw "Cannot start game on $url (port busy or server error)" }
    if ((Test-GameReady) -and !$server.HasExited) {
      Write-Host "Game at $url - Ctrl+C to stop"
      Start-Process $url
      Wait-Process -Id $server.Id
      exit 0
    }
  }
  throw "Game failed readiness check at $url"
} finally {
  if (!$server.HasExited) { $server.Kill() }
}
