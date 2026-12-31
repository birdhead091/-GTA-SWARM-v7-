$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot

foreach ($file in 'index.html', 'css/style.css', 'lib/three.min.js', 'lib/RGBELoader.js', 'js/core.js', 'js/cutscene.js', 'js/main.js') {
  if (-not (Test-Path -LiteralPath (Join-Path $Root $file) -PathType Leaf)) {
    throw "Missing game file: $file"
  }
}

$python = Get-Command python -ErrorAction SilentlyContinue
if (-not $python) {
  Write-Host '錯誤：找不到 Python。請先安裝 Python 3 並將 python 加入 PATH，再重新執行。' -ForegroundColor Red
  exit 1
}

$port = $null
foreach ($p in 8080..8099) {
  $listener = $null
  try {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $p)
    $listener.Start()
    $port = $p
    break
  } catch {
  } finally {
    if ($listener) { $listener.Stop() }
  }
}
if (-not $port) {
  Write-Host '錯誤：找不到可用的 TCP 連接埠（8080–8099）。' -ForegroundColor Red
  exit 1
}

# shortcut: port probe and python bind are separate; a port taken in between requires a rerun.
$server = Start-Process -FilePath $python.Source -ArgumentList @('-m', 'http.server', "$port", '--bind', '127.0.0.1') -WorkingDirectory $Root -PassThru -WindowStyle Hidden
try {
  $ready = $false
  for ($i = 0; $i -lt 50 -and -not $server.HasExited; $i++) {
    $client = $null
    try {
      $client = [System.Net.Sockets.TcpClient]::new()
      $client.Connect('127.0.0.1', $port)
      $ready = $true
      break
    } catch {
      Start-Sleep -Milliseconds 100
    } finally {
      if ($client) { $client.Close() }
    }
  }
  if (-not $ready) {
    Write-Host '錯誤：本機伺服器啟動失敗，請確認 Python 可正常執行。' -ForegroundColor Red
    exit 1
  }

  Write-Host ''
  Write-Host 'GTA-SWARM VI 本機伺服器已啟動'
  Write-Host ('網址：http://127.0.0.1:{0}/' -f $port) -ForegroundColor Cyan
  Write-Host '停止：在此視窗按 Ctrl+C'
  Write-Host ('目錄：{0}' -f $Root)
  Write-Host ''

  Start-Process ('http://127.0.0.1:{0}/' -f $port)
  Wait-Process -Id $server.Id -ErrorAction SilentlyContinue
} finally {
  if (-not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
}
