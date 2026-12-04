# Edge 守护：保证 9337 上的"调试版真实 Edge"一直活着（抖音小鱼插件用）
# 崩溃/被关掉时自动重新拉起；开机登录时也被计划任务拉起。
$ErrorActionPreference = 'SilentlyContinue'
$log   = 'C:\Users\FISHduoduo\.dsh\douyin-duty\edge-watchdog.log'
$edge  = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$profile = 'C:\Users\FISHduoduo\AppData\Local\Microsoft\Edge\User Data'
$port  = 9337

function Alive {
  try {
    $r = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/json/version" -TimeoutSec 4
    return ($r.StatusCode -eq 200)
  } catch { return $false }
}

function StartEdge {
  Start-Process -FilePath $edge -ArgumentList @(
    "--remote-debugging-port=$port",
    "--user-data-dir=$profile",
    '--no-first-run',
    '--no-default-browser-check'
  )
}

Add-Content $log ((Get-Date).ToString('s') + '  watchdog started')

while ($true) {
  if (-not (Alive)) {
    Add-Content $log ((Get-Date).ToString('s') + "  port $port dead -> relaunch edge")
    StartEdge
    Start-Sleep -Seconds 10
    if (-not (Alive)) {
      Add-Content $log ((Get-Date).ToString('s') + '  still dead (profile may be held by another Edge) - retry')
    }
  }
  Start-Sleep -Seconds 20
}
