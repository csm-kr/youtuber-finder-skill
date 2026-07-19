[CmdletBinding()]
param(
  [switch]$CheckOnly,
  [switch]$SkipConnectionCheck
)

$ErrorActionPreference = 'Stop'

function Resolve-Executable {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Name,
    [string[]]$Candidates = @()
  )

  $command = Get-Command $Name -ErrorAction SilentlyContinue
  if ($command) {
    if ($command.Path) { return $command.Path }
    if ($command.Source) { return $command.Source }
  }

  foreach ($candidate in $Candidates) {
    if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
      return (Resolve-Path -LiteralPath $candidate).Path
    }
  }

  return $null
}

function Add-ExecutableDirectoryToPath {
  param([Parameter(Mandatory = $true)][string]$ExecutablePath)

  $directory = Split-Path -Parent $ExecutablePath
  if (-not $directory) { return }
  $pathParts = @($env:Path -split [IO.Path]::PathSeparator)
  if ($pathParts -notcontains $directory) {
    $env:Path = $directory + [IO.Path]::PathSeparator + $env:Path
  }
}

$userProfile = [Environment]::GetFolderPath('UserProfile')
if (-not $userProfile) {
  throw '사용자 프로필 경로를 확인하지 못했습니다.'
}

$codexRoot = if ($env:CODEX_HOME) {
  [IO.Path]::GetFullPath($env:CODEX_HOME)
} else {
  Join-Path $userProfile '.codex'
}

$browserCandidates = @(
  $env:BROWSER_HARNESS_BIN,
  (Join-Path $userProfile '.local\bin\browser-harness.exe'),
  (Join-Path $userProfile '.local\bin\browser-harness.cmd')
)
$browserHarness = Resolve-Executable -Name 'browser-harness' -Candidates $browserCandidates

if (-not $browserHarness) {
  if ($CheckOnly) {
    throw 'browser-harness를 찾지 못했습니다. 최초 실행 설치가 필요합니다.'
  }

  Write-Host 'Browser Harness가 없어 사용자 계정에 최초 설치합니다.' -ForegroundColor Cyan
  Write-Host '공식 uv 설치 도구와 browser-harness 패키지를 사용합니다.'

  $uvCandidates = @(
    (Join-Path $userProfile '.local\bin\uv.exe'),
    (Join-Path $userProfile '.cargo\bin\uv.exe')
  )
  $uv = Resolve-Executable -Name 'uv' -Candidates $uvCandidates

  if (-not $uv) {
    $installerPath = Join-Path ([IO.Path]::GetTempPath()) ("uv-install-{0}.ps1" -f [Guid]::NewGuid().ToString('N'))
    try {
      Write-Host 'uv를 공식 설치 스크립트에서 내려받는 중입니다...'
      Invoke-WebRequest -Uri 'https://astral.sh/uv/install.ps1' -UseBasicParsing -OutFile $installerPath
      & powershell -NoProfile -ExecutionPolicy Bypass -File $installerPath
      if ($LASTEXITCODE -ne 0) {
        throw "uv 설치가 종료 코드 $LASTEXITCODE 로 실패했습니다."
      }
    } finally {
      if (Test-Path -LiteralPath $installerPath -PathType Leaf) {
        Remove-Item -LiteralPath $installerPath -Force
      }
    }
    $uv = Resolve-Executable -Name 'uv' -Candidates $uvCandidates
  }

  if (-not $uv) {
    throw 'uv 설치 후 실행 파일을 찾지 못했습니다. 새 PowerShell 창에서 다시 실행해 주세요.'
  }

  Add-ExecutableDirectoryToPath -ExecutablePath $uv
  Write-Host '최신 Browser Harness를 Python 3.12 격리 환경에 설치하는 중입니다...'
  & $uv tool install --python 3.12 --upgrade --force browser-harness
  if ($LASTEXITCODE -ne 0) {
    throw "browser-harness 설치가 종료 코드 $LASTEXITCODE 로 실패했습니다."
  }

  $toolBinOutput = @(& $uv tool dir --bin 2>&1)
  if ($LASTEXITCODE -ne 0 -or $toolBinOutput.Count -eq 0) {
    throw 'uv의 도구 실행 폴더를 확인하지 못했습니다.'
  }
  $toolBin = [string]$toolBinOutput[-1]
  $browserHarness = Resolve-Executable -Name 'browser-harness' -Candidates @(
    (Join-Path $toolBin 'browser-harness.exe'),
    (Join-Path $toolBin 'browser-harness.cmd'),
    (Join-Path $toolBin 'browser-harness')
  )
}

if (-not $browserHarness) {
  throw 'browser-harness 실행 파일을 찾지 못했습니다.'
}

Add-ExecutableDirectoryToPath -ExecutablePath $browserHarness
$env:BROWSER_HARNESS_BIN = $browserHarness

$browserSkillDir = Join-Path $codexRoot 'skills\browser-harness'
$browserSkillPath = Join-Path $browserSkillDir 'SKILL.md'
if (-not (Test-Path -LiteralPath $browserSkillPath -PathType Leaf)) {
  if ($CheckOnly) {
    throw "Codex용 browser-harness 스킬을 찾지 못했습니다: $browserSkillPath"
  }
  Write-Host 'Codex용 browser-harness 스킬을 등록하는 중입니다...'
  $skillOutput = @(& $browserHarness skill)
  if ($LASTEXITCODE -ne 0 -or $skillOutput.Count -eq 0) {
    throw 'browser-harness 스킬 내용을 생성하지 못했습니다.'
  }
  New-Item -ItemType Directory -Force -Path $browserSkillDir | Out-Null
  $skillText = (($skillOutput -join "`n").TrimEnd() + "`n")
  [IO.File]::WriteAllText($browserSkillPath, $skillText, [Text.UTF8Encoding]::new($false))
}

if (-not $SkipConnectionCheck) {
  Write-Host 'Chrome 연결과 Browser Harness 데몬을 확인하는 중입니다...'
  $probeOutput = @('print(page_info())' | & $browserHarness 2>&1)
  if ($LASTEXITCODE -ne 0) {
    $doctorOutput = @(& $browserHarness --doctor 2>&1)
    $details = (($probeOutput + $doctorOutput) -join "`n").Trim()
    if ($details.Length -gt 3000) { $details = $details.Substring(0, 3000) }
    throw @"
Browser Harness가 Chrome에 연결되지 않았습니다.
Chrome에서 chrome://inspect/#remote-debugging 을 열어
'Allow remote debugging for this browser instance'를 켜고 허용한 뒤 다시 실행해 주세요.

$details
"@
  }
}

$harnessHome = if ($env:BH_HOME) {
  [IO.Path]::GetFullPath($env:BH_HOME)
} elseif ($env:BROWSER_HARNESS_HOME) {
  [IO.Path]::GetFullPath($env:BROWSER_HARNESS_HOME)
} elseif ($env:XDG_CONFIG_HOME) {
  Join-Path ([IO.Path]::GetFullPath($env:XDG_CONFIG_HOME)) 'browser-harness'
} else {
  Join-Path $userProfile '.config\browser-harness'
}
$runtimeDir = if ($env:BH_RUNTIME_DIR) {
  [IO.Path]::GetFullPath($env:BH_RUNTIME_DIR)
} else {
  Join-Path $harnessHome 'runtime'
}
$endpointPath = Join-Path $runtimeDir 'bu-default.port'

if (-not $SkipConnectionCheck -and -not (Test-Path -LiteralPath $endpointPath -PathType Leaf)) {
  throw "Browser Harness 데몬 엔드포인트가 생성되지 않았습니다: $endpointPath"
}

$version = @(& $browserHarness --version 2>&1) -join ' '
Write-Host "Browser Harness 준비 완료: $version" -ForegroundColor Green
Write-Output $browserHarness
