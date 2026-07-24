param(
  [int]$Port = 43119,
  [switch]$NoBrowser,
  [switch]$SkipBrowserSetup
)

$ErrorActionPreference = 'Stop'
$uiRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$env:CODEX_UI_PORT = [string]$Port
$healthUrl = "http://127.0.0.1:$Port/api/health"
$uiUrl = "http://127.0.0.1:$Port/"

try {
  $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2
  if ($health.ok -and $health.browser_harness_ready) {
    Write-Host "이미 실행 중입니다: $($health.codex_version) · $($health.browser_harness_version)"
    if (-not $NoBrowser) { Start-Process $uiUrl }
    exit 0
  }
  throw '같은 포트에 이전 버전 또는 준비되지 않은 서버가 실행 중입니다. 해당 서버 창을 닫고 다시 실행해 주세요.'
} catch {
  if ($_.Exception.Message -like '같은 포트에*') { throw }
  # 서버가 아직 없으면 아래에서 시작한다.
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js를 찾지 못했습니다. Node.js를 설치한 뒤 다시 실행해 주세요.'
}
if (-not (Get-Command codex -ErrorAction SilentlyContinue)) {
  throw 'Codex CLI를 찾지 못했습니다. Codex CLI를 설치하고 로그인한 뒤 다시 실행해 주세요.'
}

if (-not $SkipBrowserSetup) {
  $setupCandidates = @(
    (Join-Path $uiRoot 'setup-browser-harness.ps1'),
    (Join-Path (Split-Path -Parent (Split-Path -Parent $uiRoot)) 'scripts\setup_browser_harness.ps1')
  )
  $setupScript = $setupCandidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
  if (-not $setupScript) {
    throw 'Browser Harness 최초 설치 스크립트를 찾지 못했습니다. 전체 스킬 폴더를 다시 설치해 주세요.'
  }
  & $setupScript
}

if (-not $NoBrowser) {
  Start-Job -ScriptBlock {
    param($url)
    for ($i = 0; $i -lt 40; $i++) {
      try {
        Invoke-WebRequest -Uri ($url + 'api/health') -UseBasicParsing -TimeoutSec 1 | Out-Null
        Start-Process $url
        return
      } catch {
        Start-Sleep -Milliseconds 250
      }
    }
  } -ArgumentList $uiUrl | Out-Null
}

Write-Host "유튜브 인플루언서 파인더를 시작합니다: $uiUrl"
Write-Host '조사는 포커스를 가져가지 않는 전용 백그라운드 Chrome에서 실행됩니다.'
Write-Host '이 창을 닫으면 로컬 실행 서버가 종료됩니다.'
node (Join-Path $uiRoot 'server.js')
