# 유튜브 인플루언서 파인더

> 검색 결과를 모으는 데서 끝내지 않고, **왜 이 채널이 캠페인 조건을 통과했는지** 공개 근거까지 남기는 Codex 스킬입니다.

상품과 원하는 채널 조건을 자연어로 입력하면 공개 웹에서 후보를 넓게 찾고, 실제 YouTube 채널·영상 페이지에서 구독자, 최근 영상, 조회수, 댓글, 활동성, 상품 적합성, 광고·협찬 경험을 직접 검증합니다. 결과는 `PASS`, `NEAR MATCH`, `FAIL`, `UNVERIFIED`로 분류하고 재사용 가능한 프로젝트와 HTML 보고서로 저장합니다.

![자연어로 조사 조건을 입력하는 유튜브 인플루언서 파인더 대시보드](youtuber-fider/assets/readme/dashboard.png)

## 캠페인 후보 발굴을 검증 가능한 워크플로우로

- **자연어 조건 입력**: 상품, 시장, 구독자 범위, 조회수, 댓글, 업로드 주기, 광고 경험을 한 문장으로 요청합니다.
- **YouTube 직접 검증**: 검색 스니펫에 의존하지 않고 실제 채널과 영상 페이지에서 최신 공개 수치를 확인합니다.
- **광고 근거 추적**: 제목, YouTube 유료 프로모션 표시, 펼친 설명란, 자막·영상 내 고지를 순서대로 검사하고 영상 URL과 문구를 저장합니다.
- **엄격한 필수 조건**: 한 항목이라도 기준을 충족하지 못하면 높은 정성 점수로 상쇄하지 않습니다.
- **실시간 로컬 UI**: 전체 누적 실행시간과 이번 묶음 시간을 분리하고, 고정된 묶음 ETA, 중간 PASS 결과와 Codex JSONL 로그를 보여줍니다.
- **저부하 병렬 검증**: 서로 격리된 Codex·Browser Harness 워커를 최대 2개만 병렬 실행하고, 서버가 후보 병합·점수·보고서를 단일 순서로 처리합니다.
- **누적 프로젝트**: 목표 PASS가 부족하면 기존 후보를 제외하고 다음 묶음을 조사하며, 같은 원장과 보고서를 계속 갱신합니다.

## 이런 식으로 요청합니다

### 주방용품 캠페인

```text
신제품 주방용품을 소개할 한국 여성 유튜버 5명을 찾아줘.
구독자 1만~50만 명, 최근 일반 영상 3개의 평균 조회수는 구독자의 20% 이상,
최근 60일 이내 업로드, 광고 경험은 필수.
```

### 건강식품 캠페인

```text
홍삼 스틱을 협찬할 한국 유튜버 5명을 찾아줘.
구독자는 1만~10만 명, 최근 일반 영상 3개의 평균 조회수는 5천 이상,
평균 댓글은 50개 이상이어야 해. 광고 경험이 확인된 채널을 우선해줘.
```

### 글로벌 게임 캠페인

```text
모바일 게임을 협찬할 영어권 유튜버 5명을 찾아줘.
구독자는 10만~50만 명, 최근 일반 영상 3개의 평균 조회수는 구독자의 20% 이상,
60일 이내 활동했고 모바일 게임 광고 경험이 있어야 해.
```

## 실제 프로젝트에서 찾은 결과

2026년 7월 20일 공개 정보를 기준으로 한국의 요리·살림·육아 브이로그 채널을 조사했습니다. 구독자 `1만~50만 명`, 최근 일반 영상 3개 평균 조회수/구독자 `20% 이상`, `60일 이내 활동`, 광고·협찬 경험을 필수 조건으로 적용했습니다.

**직접 검증 13명 → PASS 5명 · NEAR MATCH 2명 · FAIL 6명 · UNVERIFIED 0명**

| PASS 채널 | 구독자 | 최근 3개 평균 조회수 | 조회수/구독자 | 확인한 상업 경험 | 추천 근거 |
|---|---:|---:|---:|---|---|
| [똘비 ddolbi](https://www.youtube.com/channel/UC7_5wc5eeOXpt_WDheHgSjw/videos) | 286,000 | 235,314 | 82.3% | 유료광고 2건 | 높은 조회 효율과 명확한 유료광고 공개 문구 |
| [우엉ueong](https://www.youtube.com/channel/UCLFAwDuwnek49eR5jIxek5w/videos) | 64,300 | 26,689 | 41.5% | 유료광고 3건 | 육아·살림 맥락과 반복 검증된 광고 경험 |
| [라쥬 Lajuu 단정한 살림](https://www.youtube.com/channel/UCwDXpUH2Zg4vsqBn30n7lLw/videos) | 11,800 | 4,981 | 42.2% | 공동구매·제휴 3건 | 실제 살림 루틴과 구매 제안을 자연스럽게 결합 |
| [1404호haru](https://www.youtube.com/channel/UCEYqwbdCzBQiSxZq9MtLyZA/videos) | 26,700 | 9,816 | 36.8% | 제휴·공동구매 3건 | 청소·보관·계절 살림 콘텐츠와 높은 조회 효율 |
| [우버거 wooburger](https://www.youtube.com/channel/UCzsMwidEcY9UcC0pPddk4_g/videos) | 14,500 | 4,639 | 32.0% | 유료광고 3건 | 육아 브이로그 안에서 제품 사용 장면을 자연스럽게 구성 |

![13개 채널을 PASS, NEAR MATCH, FAIL로 분류한 실제 프로젝트 결과 화면](youtuber-fider/assets/readme/results.png)

> 위 표는 저장된 `projects/2026-07-20-요리·살림·육아-브이로그-2cd68f/scored-candidates.json`에서 확인한 실제 실행 사례입니다. 구독자와 영상 지표는 변할 수 있으며, 예시 채널이 모든 상품 캠페인에 적합하다는 뜻은 아닙니다.

## 작동 방식

1. 요청 문장을 구조화하고 필수 조건을 사용자에게 확인받습니다.
2. 상품명뿐 아니라 구매 상황, 사용 맥락, 타깃 일상, 인접 카테고리까지 검색 축을 확장합니다.
3. 최대 2개의 격리 워커가 서로 다른 검색 축에서 실제 YouTube 채널과 최근 영상 표본을 병렬 검증합니다.
4. 명확한 필수 수치 선탈락은 오래 걸리는 광고 검증을 생략하고, 후보 shard가 저장될 때마다 서버가 누적 원장을 병합·재계산합니다.
5. 목표 PASS까지 중복 채널을 제외한 다음 조사 묶음을 자동 실행합니다.
6. 후보 상세, 근거 링크, 판정 사유가 포함된 HTML 보고서를 만들고 브라우저에서 검수합니다.

## 빠른 시작

저장소 루트에는 이 `README.md`와 Git 메타파일만 두고, 설치 가능한 스킬 전체는 `youtuber-fider/` 폴더 하나에 모았습니다.

### 요구사항

- Windows PowerShell 또는 macOS `/bin/bash`
- Node.js
- 설치 및 로그인된 OpenAI Codex CLI
- 최초 Browser Harness 설치를 위한 인터넷 연결

### Windows

```powershell
$checkout = Join-Path $env:TEMP ("youtuber-finder-skill-{0}" -f [Guid]::NewGuid().ToString('N'))
git clone https://github.com/csm-kr/youtuber-finder-skill.git $checkout
$skillsRoot = Join-Path $env:USERPROFILE '.codex\skills'
New-Item -ItemType Directory -Force -Path $skillsRoot | Out-Null
$skillRoot = Join-Path $skillsRoot 'youtuber-fider'
New-Item -ItemType Directory -Force -Path $skillRoot | Out-Null
Copy-Item -Path (Join-Path $checkout 'youtuber-fider\*') -Destination $skillRoot -Recurse -Force
powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $skillRoot 'scripts\start_ui.ps1')
```

### macOS

```bash
checkout="$(mktemp -d "${TMPDIR:-/tmp}/youtuber-finder-skill.XXXXXX")"
git clone https://github.com/csm-kr/youtuber-finder-skill.git "$checkout"
skills_root="${CODEX_HOME:-$HOME/.codex}/skills"
mkdir -p "$skills_root/youtuber-fider"
cp -R "$checkout/youtuber-fider/." "$skills_root/youtuber-fider/"
/bin/bash "$skills_root/youtuber-fider/scripts/start_ui.sh"
```

첫 실행에서 Browser Harness가 없으면 공식 설치 흐름으로 자동 준비합니다. 조사마다 전용 로컬 headless Chrome과 격리된 Browser Harness 데몬을 시작하고 완료·취소 시 함께 종료합니다. 사용자의 일반 Chrome, 쿠키, 열린 탭과 분리되어 포커스를 가져가지 않습니다.

Codex에서는 이렇게 요청할 수 있습니다.

```text
$youtuber-fider UI를 열어줘.
```

## 프로젝트 산출물

각 프로젝트는 `youtuber-fider/projects/<프로젝트 ID>/`에 저장됩니다.

1. `project.json` — 조건, 목표 PASS, 실행 이력
2. `candidates.json` — 직접 검증한 원시 후보 원장
3. `scored-candidates.json` — 집계값과 PASS/NEAR/FAIL/UNVERIFIED 판정
4. `influencer-report.html` — 공유 가능한 시각 보고서
5. `final-result.json` — UI가 다시 불러오는 누적 결과

공개 정보로 직접 검증하지 못한 수치는 추정하지 않습니다. 필요한 표본이나 근거가 부족한 후보는 `UNVERIFIED`로 남기고, 임의의 0이나 부분 합계로 PASS를 만들지 않습니다.

## 더 알아보기

- [스킬 실행 지침](youtuber-fider/SKILL.md)
- [빠른 사용법](youtuber-fider/docs/youtuber-fider-quick-start.md)
- [아키텍처](youtuber-fider/docs/youtuber-fider-architecture.md)
- [진행 순서](youtuber-fider/docs/youtuber-fider-sequence-diagram.md)
