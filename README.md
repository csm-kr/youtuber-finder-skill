# sm-search-youtube-skills

상품 광고·협찬에 적합한 유튜버를 공개 웹에서 찾고 실제 YouTube 채널·영상 페이지를 검증해 HTML 보고서로 만드는 Codex 스킬입니다.

## 포함된 스킬

- `find-youtube-influencers`: 구독자, 최근 일반 영상 또는 Shorts, 댓글, 조회수, 활동성, 상품 적합성, 광고 경험을 검증하고 `PASS`, `NEAR`, `FAIL`, `UNVERIFIED`로 분류합니다.
- 번들 로컬 UI: 조건 확인, 실시간 Codex JSONL 진행 상태, 최대 5명 단위 조사와 추가 탐색, 후보 상세 보기, HTML 보고서 생성을 지원합니다.
- 최초 실행 준비: 공식 `uv`, 최신 `browser-harness` CLI와 Codex 스킬을 사용자 계정에 준비합니다. 조사는 별도의 로컬 headless Chrome에서 실행되어 사용 중인 Chrome이나 다른 앱의 포커스를 가져가지 않습니다.

## 사전 요구사항

- Windows PowerShell 또는 macOS `/bin/bash`
- Node.js
- 설치 및 로그인된 OpenAI Codex CLI
- 최초 Browser Harness 설치를 위한 인터넷 연결

## 설치

Windows PowerShell에서는 다음 명령을 실행합니다.

```powershell
$checkout = Join-Path $env:TEMP ("sm-search-youtube-skills-{0}" -f [Guid]::NewGuid().ToString('N'))
git clone https://github.com/csm-kr/sm-search-youtube-skills.git $checkout
$skillsRoot = Join-Path $env:USERPROFILE '.codex\skills'
New-Item -ItemType Directory -Force -Path $skillsRoot | Out-Null
$skillRoot = Join-Path $skillsRoot 'find-youtube-influencers'
New-Item -ItemType Directory -Force -Path $skillRoot | Out-Null
Copy-Item -Path (Join-Path $checkout 'find-youtube-influencers\*') -Destination $skillRoot -Recurse -Force
powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $skillRoot 'scripts\start_ui.ps1')
```

macOS 터미널에서는 다음 명령을 실행합니다.

```bash
checkout="$(mktemp -d "${TMPDIR:-/tmp}/sm-search-youtube-skills.XXXXXX")"
git clone https://github.com/csm-kr/sm-search-youtube-skills.git "$checkout"
skills_root="${CODEX_HOME:-$HOME/.codex}/skills"
mkdir -p "$skills_root/find-youtube-influencers"
cp -R "$checkout/find-youtube-influencers/." "$skills_root/find-youtube-influencers/"
/bin/bash "$skills_root/find-youtube-influencers/scripts/start_ui.sh"
```

첫 실행에서 Browser Harness가 없으면 공식 설치 흐름으로 자동 준비합니다. 조사마다 전용 로컬 headless Chrome과 격리된 Browser Harness 데몬을 자동으로 시작하고, 완료·취소 시 함께 종료합니다. 사용자의 일반 Chrome에 연결하지 않으므로 `chrome://inspect/#remote-debugging` 권한 설정은 필요하지 않습니다.

Codex에서는 다음처럼 실행할 수 있습니다.

```text
$find-youtube-influencers UI를 열어줘.
```

## 주요 산출물

각 실행 폴더에는 다음 순서로 파일이 생성됩니다.

1. `candidates.json`
2. `scored-candidates.json`
3. `influencer-report.html`

공개 정보로 직접 검증하지 못한 수치는 추정하지 않으며, 필수 근거가 부족한 후보는 `UNVERIFIED`로 처리합니다.
