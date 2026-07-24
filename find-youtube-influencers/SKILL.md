---
name: find-youtube-influencers
description: 공개 웹 검색과 공식 Browser 또는 로컬 Browser Harness를 이용해 상품 광고·협찬에 적합한 유튜버를 찾고, 실제 유튜브 채널·영상 페이지의 구독자·최근 영상·댓글·조회수·활동성·제품 소개와 제목·YouTube 유료 프로모션 표시·펼친 설명란·자막·영상 내 광고 경험을 검증하여 PASS·근접·탈락·검증 불가로 분류하고 HTML 보고서로 정리한다. Windows와 macOS 번들 로컬 UI에서 Browser Harness 최초 설치, Codex CLI 조건 확인, 실시간 JSONL 조사, 후보 상세 슬라이드, 1~5명 선택형 추가 탐색도 실행한다. 유튜버 찾기, 유튜브 인플루언서 조사, 협찬·광고 크리에이터 발굴, 조건별 채널 선별, 조사 UI 열기·실행, 화면에서 유튜버 찾기 요청에 사용한다.
---

# 조건 기반 유튜버 찾기

공개 정보만으로 후보를 넓게 찾은 뒤 실제 유튜브 페이지에서 최신 수치와 근거를 검증한다. 필수 조건은 점수로 상쇄하거나 사용자 허락 없이 완화하지 않는다.

## 필요한 리소스

- 검색어 확장이 필요하면 먼저 [references/search-strategies.md](references/search-strategies.md)를 읽는다.
- 조사 기록 또는 최종 응답을 만들기 전에 [references/output-schema.md](references/output-schema.md)를 읽는다.
- 수치 계산과 게이트 판정에는 `scripts/score_candidates.py`를 실행한다. 직접 암산하지 않는다.
- 계산된 JSON에서 최종 HTML 보고서를 만들 때는 `scripts/render_report.py`를 실행한다. HTML을 손으로 복제하지 않는다.
- 유튜브 페이지를 열기 전에 설치된 `control-in-app-browser` 스킬의 `SKILL.md`를 끝까지 읽고 그 지침을 따른다. 공식 인앱 Browser를 시작했다는 사실을 사용자에게 알린다.
- Browser를 시작하기 직전에 선택한 브라우저의 `documentation()`에 정의된 탭 목록 API로 기존 탭 식별자를 기록한다. 조사와 보고서 검수가 끝나면 이번 작업에서 새로 연 탭만 닫고 같은 API로 닫힘을 확인한다. 기존 사용자 탭이나 로컬 브라우저 전체를 닫지 않는다. 전용 브라우저를 시작했다면 Browser 스킬 지침에 따라 종료 여부를 확인하고 정리한다.
- 번들 로컬 UI가 사전 구성한 Browser Harness 실행에서는 인앱 Browser 대신 설치된 `browser-harness` 스킬을 끝까지 읽고 `browser-harness` 명령과 전용 로컬 headless Chrome 데몬을 사용한다. 사용자의 일반 Chrome에 연결하거나 구형 `browser-use` 명령을 호출하지 않고, 프롬프트가 지정한 Browser Harness 환경 변수도 변경하지 않는다.

## UI 진행 상태 연동

프롬프트에 `UI_RUN_ID`, `UI_STATUS_PATH`, `UI_SCORED_PATH`, `UI_REPORT_PATH`가 있으면 [references/output-schema.md](references/output-schema.md)의 UI 상태 규약을 따른다.

1. 네 경로가 현재 작업공간의 `ui/public/research-runs/<UI_RUN_ID>/` 아래인지 확인한다. 바깥 경로나 `..`가 있으면 쓰지 않는다.
2. 조건을 확정하면 `criteria`, 후보 수집을 시작하면 `discovery`, YouTube 직접 검증을 시작하면 `verification`, 스코어러를 실행하면 `scoring`, HTML 생성을 시작하면 `reporting` 상태를 기록한다.
3. 상태가 바뀌거나 실제 후보·검증 수가 늘어난 주요 시점에만 `status.json`을 갱신한다. 로그에는 실제 완료한 작업만 적고 예정 작업을 완료처럼 쓰지 않는다.
4. 중단되면 가능한 경우 `error` 상태와 실제 원인을 기록한다. CAPTCHA, 로그인, 사용자 확인이 필요하면 우회하지 않는다.
5. 최종 계산 JSON과 HTML을 지정된 UI 경로에도 복사한 뒤 파일 존재를 확인하고 마지막으로 `complete` 상태를 기록한다.

## 로컬 조사 UI

사용자가 UI, 화면, 앱, 대시보드로 실행하거나 사용법을 쉽게 안내해 달라고 하면 별도 ZIP을 요구하지 말고 이 스킬에 포함된 UI를 실행한다.

```text
Windows: powershell -NoProfile -ExecutionPolicy Bypass -File "<이 스킬 폴더>\scripts\start_ui.ps1"
macOS:  /bin/bash "<이 스킬 폴더>/scripts/start_ui.sh"
```

- 스킬 폴더는 현재 `SKILL.md`의 실제 위치를 기준으로 결정한다. 설치 경로나 현재 작업 폴더를 하드코딩하지 않는다.
- 실행 환경을 확인해 Windows에서는 `scripts/start_ui.ps1`, macOS에서는 `scripts/start_ui.sh`를 사용한다. macOS에서 PowerShell 런처를 실행하거나 Windows에서 Bash 런처를 실행하지 않는다.
- 런처는 이 스킬 루트를 `CODEX_UI_WORKSPACE`로 전달하고 `http://127.0.0.1:43119/`만 연다. 조사 프로젝트는 그 루트의 `projects/`에 저장한다.
- Node.js와 로그인된 Codex CLI가 없으면 임의 설치하지 말고 필요한 항목을 사용자에게 알린다.
- 첫 실행 전에 Browser Harness 사용자 계정 설치가 진행된다고 사용자에게 알린다. Windows 런처는 공식 uv PowerShell 설치 스크립트, macOS 런처는 공식 `curl -LsSf https://astral.sh/uv/install.sh | sh` 흐름을 사용한다. 두 환경 모두 최신 `browser-harness` CLI와 Codex 스킬을 등록한다.
- 확정 조사를 시작할 때 UI 서버가 최대 2개의 검증 워커를 병렬로 실행한다. 각 워커에는 서로 다른 검색 축, 전용 로컬 headless Chrome, 별도 Browser Harness 홈·런타임·임시 폴더·프로필을 할당한다. 창을 표시하지 않아 사용 중인 앱의 포커스를 가져가지 않으며 완료·취소·서버 종료 시 자식 프로세스와 함께 정리한다. 사용자의 일반 Chrome이나 기본 프로필에는 연결하지 않는다.
- UI의 조건 확인과 예시 생성은 별도 `read-only` Codex 실행이다. 조사 확정 후에만 네트워크가 허용된 조사 실행을 시작한다.
- 조사 단계는 실제 JSONL 실행 이벤트와 이번 실행에서 변경된 산출물로 판정한다. 추가 조사 때 이미 존재하던 파일을 새 단계 완료로 오인하지 않는다. 각 워커는 자기 임시 `candidates.json` shard만 완전한 JSON으로 교체하고, UI 서버만 두 shard의 중복 제거, 누적 `candidates.json` 저장, `score_candidates.py` 실행, `scored-candidates.json` 저장, 최종 `influencer-report.html` 생성·검수를 순서대로 수행한다.
- 진행 화면에는 실제 단계 가중치와 이번 묶음의 검증 후보 수를 바탕으로 진행률을 표시하고, `전체 조사 경과`·`이번 묶음 경과`·`이번 묶음 남은 예상`을 나란히 보여 준다. 전체 조사 경과는 `project.json.executions`의 실제 시작·종료 구간을 합산하여 수동 중단 사이의 대기시간은 제외하고, 완료·실패·취소된 묶음과 현재 묶음을 누적한다. 이번 묶음 예상은 최근 완료 묶음 최대 3개의 중앙값(기록이 없으면 약 20분)으로 시작 시 한 번 고정한다. 경과가 예상을 넘으면 예상 종료를 계속 뒤로 미루지 않고 `예상 초과 · 진행 중`으로 표시한다.
- 확정 조사를 시작할 때 스킬 실행 루트의 `projects/<프로젝트 ID>/` 폴더 하나를 만든다. `project.json`, `candidates.json`, `scored-candidates.json`, `influencer-report.html`, `final-result.json`을 하위 배치 폴더 없이 이 폴더에 누적하고 UI 상단에 실제 경로와 브라우저·`폴더열기` 동작을 표시한다.
- `result_count`는 반환 후보 수가 아니라 확보할 PASS 목표 수다. 한 조사 묶음은 후보 최대 5명을 검증하고, PASS가 `result_count`(최대 5)에 못 미치면 같은 프로젝트 폴더의 기존 후보를 읽고 채널 URL·이름 중복을 제외한 다음 묶음을 자동 실행한다. 새 고유 후보가 두 번 연속 없거나 안전 한도에 도달하면 부족 수와 이유를 표시하고 멈춘다.
- 후보 한 명의 직접 검증이 끝날 때마다 전체 묶음을 기다리지 말고 워커가 자기 shard를 완전한 JSON으로 교체한다. UI 서버는 변경된 shard를 단일 쓰기 순서로 누적 `candidates.json`에 병합하고 `score_candidates.py`로 누적 전체를 다시 계산해 `scored-candidates.json`을 갱신한다. UI는 조사 단계가 계속되는 동안에도 새 PASS를 즉시 결과 화면에 추가하고, 누적 PASS 목표가 채워지면 남은 워커 프로세스 트리를 종료한다. 최종 HTML 보고서는 모든 워커가 정착한 뒤 한 번만 생성·검수한다.
- 사용자가 중간 결과 화면을 보고 있어도 자동 추가 조사를 중단하거나 진행 화면으로 강제 이동하지 않는다. 새 PASS는 같은 결과 목록에 누적하고 목표 PASS를 채운 뒤에만 정상 완료한다.
- `새 후보 더 탐색하기`도 선택한 프로젝트 폴더를 재사용한다. 사용자는 한 번에 추가할 PASS 목표를 1~5명 중에서 선택하며, 기존 목표에 선택값을 더한 누적 목표로 즉시 표시한다. 예를 들어 PASS 2/2에서 2명을 선택하면 조사 시작과 함께 PASS 2/4 · 조사 중으로 바뀐다. 이전 후보를 다시 조사하거나 재정렬해 새 결과처럼 내보내지 않고, 누적 원장·점수·HTML 보고서를 갱신한다.
- 왼쪽 프로젝트 목록에서 무엇을 조사했는지 확인하고 저장된 결과를 다시 열 수 있다. 완료 시 외부 HTML로 강제 이동하지 않고 UI 결과 화면을 표시하며, HTML은 사용자가 `브라우저에서 열기`를 눌렀을 때만 연다.
- UI 실행 요청만 받았으면 채팅에서 별도 유튜버 조사를 동시에 시작하지 않는다.

## 1. 조건을 구조화한다

자연어 요청을 다음 필드로 정리한다.

`product`, `category`, `market`, `language`, `target_audience`, `subscriber_min`, `subscriber_max`, `recent_video_count`, `recent_content_type`, `comment_rule`, `minimum_comment_total`, `minimum_average_comments`, `minimum_average_views`, `upload_recency_days`, `sponsored_content_required`, `preferred_content`, `excluded_content`, `result_count`, `strictness`.

지정되지 않은 값에는 다음 기본값을 적용한다.

- `market`: 한국
- `language`: 한국어
- `recent_video_count`: 3
- `recent_content_type`: `longform`(채널의 동영상 탭에 있는 최신 일반 영상)
- `subscriber_max`: 100000
- `result_count`: 5. 확보할 PASS 목표이며 최대 5다. 자동화·봇 탐지 위험을 줄이기 위해 한 실행에서 검증하는 후보는 최대 5명으로 제한하고, 목표 미달이면 새 후보 묶음을 이어서 실행한다.
- `upload_recency_days`: 90
- `sponsored_content_required`: false. 단, 검증된 경험자를 순위에서 우선한다.
- `strictness`: `strict`

상품이나 필수 게이트의 의미를 안전하게 정할 수 없을 때만 질문한다. 질문은 한 번에 꼭 필요한 것만 최대 3개로 제한한다. 기본값으로 해결되는 내용은 묻지 않는다. “댓글 500개”가 합계인지 영상별·평균인지 문맥상 불명확하면 확인한다. 문맥이 최근 3개 댓글 기준이면 기본적으로 합계로 해석하되 이 해석을 조사 기준에 명시한다.

일반 영상과 Shorts를 같은 표본에 섞지 않는다. 사용자가 전체 업로드를 요청해도 `longform`과 `shorts`를 별도 코호트로 계산하고 결과를 분리한다. 사용자가 “최근 영상”이라고만 하면 `longform`으로 해석한다.

조사를 시작하기 전에 기준을 한 문장으로 요약하고 진행 상황을 알린다.

## 2. 상품과 타깃을 해석한다

상품명 일치 영상에만 매달리지 말고 구매 상황, 사용 맥락, 타깃의 일상, 인접 카테고리, 경쟁 제품으로 확장한다. 시청자 성별·연령은 공개 자료 없이 단정하지 않는다. 콘텐츠에 근거한 판단은 반드시 “추정”이라고 표시하고 근거를 적는다.

브랜드 안전성에서 논란, 위험 표현, 경쟁 브랜드 독점 가능성을 공개 근거로 점검한다. 확인되지 않은 광고 단가, 연락처, 매출 효과는 만들지 않는다.

## 3. 초기 후보를 넓게 수집한다

먼저 공개 웹 검색을 사용한다. 검색 결과는 후보 발견 용도로만 쓰며 현재 구독자·댓글·조회수의 최종 근거로 쓰지 않는다.

상품, 리뷰, 추천, 사용 상황, 브이로그, 타깃, 유료광고, 협찬, 신제품, 인접 카테고리, 경쟁 제품 조합을 여러 개 사용한다. 광고 경험 후보를 찾을 때는 [references/search-strategies.md](references/search-strategies.md)의 명확한 광고 표기어와 수동 검토 신호를 함께 사용한다. 검색 결과의 표기어는 후보 발견 단서일 뿐 광고 경험의 최종 근거로 채택하지 않는다. 최종 목표 수의 최소 3배를 1차 후보로 수집한다. 후보가 중복되면 채널 URL 기준으로 합친다. 초기 후보 수집이 끝나면 후보 수와 주요 검색 축을 짧게 알린다.

추가 배치 요청에서는 프로젝트 폴더의 기존 `final-result.json`, `candidates.json`, `scored-candidates.json`을 먼저 읽는다. URL을 우선하고 채널명을 보조 키로 사용해 기존 채널을 모두 제외한다. 이전 결과를 재정렬해 다시 내보내지 말고 새 검색 축으로 후보를 넓힌 뒤 직접 검증한다. 새 원시 후보는 기존 `candidates.json`에 중복 없이 합치고, 누적 전체를 다시 계산해 `scored-candidates.json`과 `influencer-report.html`을 갱신한다. 한 추가 배치의 새 후보 응답은 최대 5명이다.

## 4. Browser Use로 직접 검증한다

Playwright MCP나 임의의 외부 브라우저 자동화로 대체하지 않는다. 공식 Browser Use를 사용하고 다음 원칙을 지킨다.

1. 실제 채널 페이지를 열어 정확한 채널명, 채널 URL, 현재 공개 구독자 수를 기록한다.
2. 요청한 콘텐츠 탭에서 최신순으로 영상을 확인한다. 고정 영상, 라이브 다시보기, 멤버십 전용, 운영 공지 등 부적합 항목은 제외하고 이유를 기록한다.
3. 각 유효 영상 페이지를 열어 제목, 실제 URL, 게시일, 조회수, 공개 댓글 수를 확인한다.
4. 관련 제품 콘텐츠, 업로드 주기, 콘텐츠 분위기, 예상 시청자, 상품을 자연스럽게 넣을 수 있는 아이디어를 기록한다.
5. 광고 경험은 아래의 6단계 절차로 별도 검증한다. 최근 수치 표본에 광고 영상이 없으면 채널명과 광고 표지어로 찾은 과거 영상을 추가로 열 수 있으며, 이 영상은 최근 수치 계산 표본에 섞지 않는다.
6. 최종 후보 URL과 광고 근거 URL은 실제로 열어 확인한 주소만 사용한다.

로컬 UI의 병렬 검증 워커는 비용이 낮은 필수 게이트를 먼저 확인한다. 채널·구독자, 요청한 최근 영상 표본, 조회수·댓글·업로드 최신성을 원시 레코드에 기록하고 워커 로컬 `candidates.json`에 대해 `score_candidates.py`를 먼저 실행한다. 광고 근거가 있어도 회복할 수 없는 필수 수치 조건의 명확한 FAIL이 이미 확인되면 해당 실패 근거를 유지하고, 수행하지 않은 광고 단계는 `NOT_CHECKED`, `sponsorship_evidence`는 `미검증: 필수 수치 조건 선탈락으로 광고 검증 생략`으로 기록한 뒤 광고 탐색을 생략한다. 아직 PASS 또는 NEAR 가능성이 있거나 광고 경험 자체가 유일하게 남은 필수 게이트라면 아래 6단계를 끝까지 수행한다.

### 광고 경험 6단계 검증

각 검증 영상에서 다음 순서를 바꾸거나 앞 단계를 생략하지 않는다. 첫 단계에서 근거를 찾더라도 가능한 공개 단계는 계속 확인해 근거를 교차 검증한다.

1. **제목**: 제목 전체에서 명확한 광고 표기어와 수동 검토 신호를 확인한다. `광고 아님`, `협찬 아님`, `내돈내산`, `광고·협찬 문의`처럼 현재 영상의 광고 경험을 뜻하지 않는 문맥은 제외한다.
2. **YouTube 유료 프로모션 표시**: 플레이어 또는 영상 페이지에 YouTube가 제공하는 `유료 프로모션 포함` 공개 문구가 있는지 확인한다. 이 표시는 광고 관계의 강한 근거지만 현금·현물 등 대가 유형은 별도 근거가 없으면 단정하지 않는다.
3. **펼친 설명란**: `더보기`를 눌러 설명 전체를 펼친 뒤 [references/search-strategies.md](references/search-strategies.md)의 광고 표기어를 확인한다. `협찬`, `제품 제공` 같은 단어는 광고주로부터 현재 영상 제작과 관련해 받은 대가라는 문맥이 있을 때만 확정 근거로 쓴다.
4. **자막·영상 내 표시**: 공개 자막이나 스크립트가 있으면 전체에서 광고 고지 표현을 검색한다. 자막이 없거나 화면 표기가 별도일 수 있으면 영상 시작부와 광고·제품 소개 구간의 자막·배너·타이틀카드·화면 문구를 확인한다. 공개 자막·영상 재생·화면 확인이 막히면 확인한 것처럼 추정하지 않는다.
   - 자막 API 또는 timedtext 응답이 비어 있어도 영상 페이지의 `스크립트 표시` 패널이 있으면 반드시 열어 본문 세그먼트를 다시 확인한다. 패널도 비어 있거나 접근할 수 없을 때만 자막 단계를 `UNAVAILABLE`로 둔다.
   - 구매처·상품 링크가 있으면 링크와 연결된 제품 소개 구간을 우선 확인한다. 판매처를 특정하면서 `보내 주셨어요`, `보내주신`, `받았어요`, `제공해 주셨어요`처럼 무상 제공 사실을 말하면 `제품 제공`이나 `협찬`이라는 단어가 없어도 `VERIFIED_IN_KIND` 근거로 기록한다.
   - 구매처·상품 링크만 있고 제공·수수료·공동구매·광고주 관계를 확인하지 못하면 자동 확정하지 않고 `LIKELY_COMMERCIAL`로 둔다. 접근 가능한 링크·고정댓글을 이미 확인한 경우에는 이를 `UNVERIFIED`나 `확인불가`로 표시하지 않는다.
5. **근거 저장**: 근거가 있으면 영상 URL, 출처 단계, 실제 문구, 대가 유형, 확인 날짜를 저장한다. 자막·영상 내 근거는 가능한 경우 타임스탬프도 저장한다. `유료광고`, `광고비 지급`처럼 금전 대가가 명확하면 `VERIFIED_PAID`, `제품·서비스 무료 제공/대여`는 `VERIFIED_IN_KIND`로 기록한다. YouTube 유료 프로모션 표시처럼 상업 관계는 확인되지만 대가 유형을 알 수 없으면 `VERIFIED_COMMERCIAL`로 기록한다. 제휴·수익배분이 명시되면 실제 문맥에 따라 검증 상태를 정한다. 모호한 신호만 있으면 `LIKELY_COMMERCIAL`로 두고 광고 경험을 확정하지 않는다.
6. **미발견·확인 불가 처리**: 제목, YouTube 표시, 펼친 설명란, 자막·영상 내 표시를 모두 실제 확인했는데 근거가 없으면 `sponsored_content_verified: false`, `advertising_experience_status: "NO_PUBLIC_EVIDENCE"`, `sponsorship_evidence: "근거없음"`으로 기록한다. 하나라도 접근·재생·자막·화면 확인이 막혀 끝내 검사하지 못했고 다른 단계에서도 근거가 없으면 `sponsored_content_verified: null`, `advertising_experience_status: "UNVERIFIED"`, `sponsorship_evidence: "확인불가: <이유>"`로 기록한다. `근거없음`은 확인한 공개 범위에서 표기를 찾지 못했다는 뜻이며 광고를 한 적이 없다는 단정이 아니다.

단계별 결과는 [references/output-schema.md](references/output-schema.md)의 `advertising_verification`과 `advertising_evidence`에 기록한다. 명확한 근거 하나가 있으면 광고 경험은 검증할 수 있지만, 상충하는 `내돈내산`·부정 표현이나 대가 유형 불일치가 있으면 `LIKELY_COMMERCIAL` 또는 `UNVERIFIED`로 낮추고 이유를 남긴다.

첫 후보의 검증 결과가 나오면 확인 가능한 데이터와 막힌 항목을 짧게 공유한다. CAPTCHA·사람 확인은 우회하지 않는다. 로그인, 비밀번호, MFA 또는 계정 접근이 필요하면 중단하고 공개 정보로 확인할 수 없다고 표시한다. 같은 페이지를 무한 반복하지 않는다.

댓글 비활성화나 비공개 수치는 추정하지 말고 `null`과 “확인 불가”로 기록한다. `1.2천`처럼 축약된 값은 실제 영상 페이지에서 더 정확한 공개 값을 찾고, 정확한 값이 끝내 없으면 표시 문자열과 근사치라는 사실을 별도 기록한다. 근사치를 엄격한 경계값의 PASS 근거로 쓰지 않는다.

## 5. 계산하고 필수 조건을 판정한다

후보 한 명의 직접 검증이 끝날 때마다 해당 레코드를 최신 영상부터 배열한 JSON에 저장하고 다음처럼 실행한다. 단독 실행은 누적 `candidates.json`을 직접 갱신하고, 로컬 UI의 병렬 워커는 자기 shard만 갱신한 뒤 UI 서버의 단일 writer가 누적 원장과 점수 파일을 갱신한다. 묶음 전체가 끝날 때까지 계산을 미루지 않는다.

```text
python scripts/score_candidates.py --input candidates.json --pretty
```

스크립트에는 `evaluation_date`를 확인 날짜로 전달한다. `recent_content_type`에는 `longform` 또는 `shorts`만 전달한다. 전체 업로드는 두 번 나누어 계산한다.

계산식은 다음과 같다.

- `comment_total = 최근 N개 유효 영상 댓글 수의 합`
- `average_comments = comment_total / N`
- `average_views = 최근 N개 유효 영상 조회수 합 / N`
- `engagement_by_views = comment_total / 최근 N개 조회수 합 * 100`

하나라도 필요한 값이 없거나 N개 표본이 완성되지 않으면 해당 집계값을 임의의 0이나 부분 합계로 만들지 않는다.

판정은 다음과 같다.

- `PASS`: 모든 필수 게이트와 증거 요건을 충족한다.
- `NEAR MATCH`: 검증이 완료되었고 필수 수치 조건 하나만 근소하게 미달한다. PASS로 승격하지 않는다.
- `FAIL`: 둘 이상의 필수 조건이 미달하거나 하나가 크게 미달한다.
- `UNVERIFIED`: 필수 공개 정보나 근거가 부족해 판정할 수 없다.

필수 게이트는 종합 점수로 상쇄하지 않는다. `PASS`는 사용자가 요청한 모든 필수 조건을 통과했다는 뜻이고, 종합 점수는 6개 정성 점수가 모두 있을 때만 계산하는 참고값이다. 광고·협찬 경험이 필수 조건이 아닌 조사에서는 광고 경험 점수가 미산정이어도 `PASS`가 가능하다. UI와 보고서에는 이 경우를 `공개 근거 부족`으로 뚝뚝하게 표시하지 말고 `미산정 (광고 경험 점수 없음)`처럼 누락 구성요소를 명시한다. `strictness: flexible`도 자동 완화를 뜻하지 않으며 근접 후보 설명 범위에만 영향을 준다.

## 6. 광고 적합성을 평가한다

공개 근거가 있는 경우에만 각 항목을 0~5점으로 평가한다. 모르면 `null`로 둔다.

- Product Fit: 30%
- Audience Fit: 20%
- Engagement: 20%
- Reach: 15%
- Advertising Experience: 10%
- Activity: 5%

Commercial Fit, Brand Safety, Authenticity도 별도로 0~5점 또는 `null`로 기록하고 상세 분석에 반영한다. 가중 점수는 여섯 기본 항목이 모두 확인된 경우에만 계산한다. 상품 적합성이나 시청자 적합성 추정에는 근거를 붙인다.

Advertising Experience는 `VERIFIED_PAID`, `VERIFIED_IN_KIND`, `VERIFIED_COMMERCIAL`처럼 실제 공개 근거가 있을 때만 점수를 부여한다. 대가 유형을 알 수 없는 `VERIFIED_COMMERCIAL`은 유형을 추정하지 말고 근거 완전성에 맞춰 보수적으로 평가한다. `LIKELY_COMMERCIAL`, `NO_PUBLIC_EVIDENCE`, `UNVERIFIED`는 광고 경험 점수를 `null`로 둔다. `sponsored_content_required: true`일 때는 검증된 광고·협찬 경험만 필수 게이트를 통과하며, `근거없음`은 FAIL, `확인불가`와 모호한 신호는 UNVERIFIED로 처리한다.

조건이 강해 PASS가 부족할 것으로 보이면 그 사실을 중간에 알리되 조건을 바꾸지 않는다.

## 7. 교차 검증하고 출력한다

최종 검증을 시작한다고 알린 뒤 각 PASS 후보를 다시 열어 다음 증거를 재확인한다.

- 채널 페이지와 현재 구독자 수
- 요청한 유형의 최근 N개 영상 링크
- 영상별 공개 댓글 수, 댓글 합계, 평균 조회수
- 상품 관련성 근거
- 광고·제품 소개 경험의 출처·문구·URL·가능한 타임스탬프 또는 `근거없음`/`확인불가: <이유>`
- 확인 날짜

증거가 부족하면 PASS에서 `UNVERIFIED`로 내린다. 순위는 PASS 안에서만 가중 점수, 핵심 적합성, 근거 완전성을 함께 사용한다. 점수가 `null`이면 억지로 수치 순위를 만들지 말고 정성 근거를 명시한다.

광고 경험 표시는 `VERIFIED_PAID`이면 금전 광고 근거, `VERIFIED_IN_KIND`이면 제공·대여 근거, `VERIFIED_COMMERCIAL`이면 대가 유형 미상의 검증된 상업 관계, `LIKELY_COMMERCIAL`이면 수동 검토 필요 신호를 요약한다. `NO_PUBLIC_EVIDENCE`는 반드시 `근거없음`, `UNVERIFIED`는 반드시 `확인불가: <이유>`로 출력한다. `근거없음`을 `광고 안 함`으로 바꾸지 않는다.

UI 최종 구조화 응답에서는 후보의 `advertising_experience`, `advertising_detail`, `advertising_evidence`와 영상의 `ad_label`에도 같은 표현을 사용한다. 검증된 광고 영상은 실제로 연 HTTPS YouTube URL 기준으로 중복 제거하여 `advertising_evidence`에 영상별 한 항목씩 복사하고, 제목·URL·출처·실제 문구·관계 유형·타임스탬프·확인일을 유지한다. URL을 `advertising_detail` 요약 문장만으로 대체하지 않는다. `NO_PUBLIC_EVIDENCE`는 `근거없음`, `UNVERIFIED`는 `확인불가: <이유>`, `LIKELY_COMMERCIAL`은 `수동 검토 필요`로 매핑한다.

최종 응답은 조사 기준 한 문장, PASS 표, 후보별 상세 분석, NEAR MATCH 표, FAIL/UNVERIFIED 요약, 최종 집계와 다음 행동 순서로 작성한다. 채널명과 영상명에 검증된 유튜브 URL을 연결한다. 확인 날짜를 표시한다.

PASS가 없으면 “현재 검증한 후보 중 모든 조건을 충족한 채널은 찾지 못했다”고 명확히 말하고 조사한 수, 가장 잦은 탈락 조건, NEAR MATCH 최대 5명, 가능한 완화와 예상 영향을 제안한다. 사용자 허락 전에는 완화 후보를 PASS로 표시하지 않는다. 일반 영상 결과가 크게 달라질 가능성이 있을 때만 별도의 Shorts 후보군 조사를 다음 행동으로 제안한다.

## 8. HTML 보고서를 생성하고 검수한다

조사가 끝나면 Markdown 응답과 별도로 자체 포함형 HTML 보고서를 기본 생성한다. 사용자가 명시적으로 파일 생성을 원하지 않는다고 했을 때만 생략한다.

1. `score_candidates.py` 출력 JSON에 `report_metadata`와 후보별 정성 분석 필드를 채운다. 수치·상태를 손으로 다시 계산하거나 변경하지 않는다.
2. 다음 명령으로 HTML을 만든다.

```text
python scripts/render_report.py --input scored-candidates.json --output influencer-report.html
```

3. 보고서에는 조사 기준, 확인일, 조사 후보 수, PASS/NEAR MATCH/FAIL/UNVERIFIED 집계, 후보 표, PASS와 근접 후보의 상세 근거, 최근 영상 링크와 수치, 광고 경험의 단계별 검증 결과와 검증된 광고 영상별 클릭 가능한 링크 또는 `근거없음`/`확인불가`, 주요 탈락 원인, 다음 행동, 방법론·한계를 포함한다.
4. 채널·영상 링크는 실제로 열어 확인한 HTTPS 유튜브 주소만 활성화한다. 렌더러는 다른 도메인 URL을 링크로 만들지 않는다.
5. 외부 CSS·JavaScript·폰트·이미지 없이 한 파일로 생성한다. 모든 동적 문자열은 HTML 이스케이프하고 모바일·인쇄 레이아웃을 유지한다.
6. Browser Use로 생성한 로컬 HTML을 열어 제목, 표, 상태 집계, 링크, 긴 채널명, 모바일 폭을 시각적으로 검수한다. 깨진 링크나 잘린 콘텐츠가 있으면 수정하고 다시 생성한다.
7. 검수가 끝나면 조사 시작 전에 기록한 탭과 비교하여 이번 작업에서 연 유튜브·검색·로컬 보고서 탭만 닫는다. 잠시 기다린 뒤 선택한 브라우저 문서의 탭 목록 API로 남은 작업 탭이 없는지 확인한다.
8. 최종 응답에는 HTML 파일의 클릭 가능한 경로를 제공하고, 보고서가 어느 날짜의 공개 정보에 근거하는지 밝힌다.
