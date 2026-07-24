# 유튜버 찾기 스킬 아키텍처

이 문서는 `find-youtube-influencers` 스킬의 전체 구조와 번들 로컬 UI의 실행 방식을 설명한다. 특히 로컬 Node.js 서버, Codex CLI, Browser Harness, Python 판정 스크립트, 프로젝트 파일이 어떤 책임을 나누는지에 초점을 둔다.

처음 실행하는 방법은 [유튜버 찾기 빠른 사용법](./find-youtube-influencers-quick-start.md), 조사 단계의 시간 순서는 [유튜버 찾기 스킬 진행 순서](./find-youtube-influencers-sequence-diagram.md)에서 볼 수 있다.

## 한눈에 보는 구조

이 스킬에는 두 가지 실행 표면이 있다.

1. 채팅에서 직접 실행할 때는 Codex가 스킬 지침을 읽고 공식 인앱 Browser로 공개 웹과 YouTube를 검증한다.
2. 번들 로컬 UI에서 실행할 때는 로컬 Node.js 서버가 최대 2개의 Codex 검증 워커와 워커별 전용 Browser Harness·Headless Chrome을 오케스트레이션한다.

로컬 UI 경로에서 Node 서버는 직접 YouTube를 스크래핑하거나 후보를 판정하지 않는다. Node 서버의 역할은 요청 접수, 프로세스 실행, 실행 격리, 이벤트 중계, 산출물 감시, 프로젝트 보존이다. 실제 조사 판단은 Codex가 하고, 수치 계산은 Python 스코어러가 결정론적으로 수행한다.

```mermaid
flowchart LR
    User[사용자] --> UI[로컬 웹 UI<br/>Influencer Finder.dc.html]
    UI -->|REST 요청| Node[로컬 Node.js 서버<br/>127.0.0.1:43119]
    Node -->|SSE 이벤트| UI

    Node -->|최대 2개 자식 프로세스| Codex[격리 Codex 검증 워커]
    Node -->|워커별 시작·정리| Chrome[전용 Headless Chrome × 2]
    Node -->|워커별 연결 준비·검사| Harness[Browser Harness 데몬 × 2]

    Codex -->|Browser Harness 명령| Harness
    Harness -->|CDP| Chrome
    Chrome --> Web[공개 웹·YouTube]

    Codex -->|worker-local shard| Node
    Node --> Scorer[score_candidates.py]
    Node --> Renderer[render_report.py]
    Node --> Files[(projects/project-id)]
```

## 컴포넌트와 책임

| 컴포넌트 | 구현 | 책임 |
|---|---|---|
| 스킬 지침 | `.agents/skills/find-youtube-influencers/SKILL.md` | 조건 해석, 후보 발견, YouTube 직접 검증, 광고 경험 검증, 판정·보고 원칙 정의 |
| 로컬 프런트엔드 | `assets/ui/Influencer Finder.dc.html` | 조건 입력·승인, 실행 로그·단계·중간 결과 표시, 프로젝트 탐색, 추가 조사·취소 요청 |
| UI 런타임 | `assets/ui/support.js` | `.dc.html` 템플릿을 React 컴포넌트로 부팅하는 생성 코드 |
| 로컬 백엔드 | `assets/ui/server.js` | 정적 파일·REST·SSE 제공, 최대 2개 검증 워커 실행, shard 단일 병합, 점수·보고서 직렬 실행, 프로젝트·실행 상태 관리 |
| 브라우저 관리자 | `assets/ui/background-browser.js` | 실행별 Headless Chrome 탐색, 시작, CDP 포트 확인, 종료 |
| 브라우저 자동화 | 설치된 `browser-harness` CLI·스킬 | 전용 Chrome을 제어해 실제 채널·영상 페이지와 보고서 화면 검증 |
| 조사 에이전트 | Codex CLI 자식 프로세스 최대 2개 | 서로 다른 검색 축에서 공개 검색·YouTube 검증을 수행하고 자기 임시 후보 shard만 갱신 |
| 판정 엔진 | `scripts/score_candidates.py` | 댓글·조회수·활동성 집계, 필수 게이트 판정, PASS·NEAR MATCH·FAIL·UNVERIFIED 분류 |
| 보고서 엔진 | `scripts/render_report.py` | 계산 JSON을 외부 자산 없는 자체 포함형 HTML 보고서로 변환 |
| 영속 저장소 | `projects/<project-id>/` | 프로젝트 메타데이터, 누적 후보 원장, 점수 결과, HTML, 최종 UI 결과 보존 |

## 로컬 Node.js 백엔드

### 형태와 배포 범위

`server.js`는 Express 같은 프레임워크를 쓰지 않고 Node.js 내장 모듈 `http`, `fs`, `path`, `os`, `crypto`, `child_process`만 사용하는 단일 프로세스 서버다. 이 때문에 `package.json`이나 `npm install` 단계가 없다.

- 바인딩 주소: `127.0.0.1`
- 기본 포트: `43119`
- 포트 변경: `CODEX_UI_PORT`
- 작업 루트: 런처가 넘긴 `CODEX_UI_WORKSPACE`, 기본값은 스킬 루트
- 프로젝트 루트: `<workspace>/projects`
- 프로세스 내 실행 레지스트리: `Map` 기반 `runs`

루프백 주소에만 바인딩하므로 같은 컴퓨터에서 쓰는 로컬 도구를 전제로 한다. 인증과 TLS가 없는 대신 외부 네트워크 인터페이스에는 직접 노출하지 않는다.

### 백엔드가 하는 일

- 정적 UI와 `support.js`를 제공한다.
- 자연어 조건 해석과 예시 생성은 각 1개 Codex CLI 자식 프로세스, 실제 조사는 최대 2개 격리 검증 워커로 시작한다.
- Codex의 JSONL 표준 출력을 읽어 브라우저에 SSE로 중계한다.
- 실행 이벤트를 최대 1,000개까지 메모리에 보관해 재연결 시 재전송한다.
- 조사 워커마다 별도 Headless Chrome 프로필과 Browser Harness 홈·런타임·임시 폴더를 만든다.
- 각 워커의 임시 `candidates.json` shard를 감시해 URL·채널명 중복을 제거하고 프로젝트 원장에 단일 순서로 반영한다.
- 프로젝트 `candidates.json` 변경 뒤 Python 스코어러를 실행하며, 두 워커가 끝난 뒤 HTML 보고서를 한 번 생성·검수한다.
- `scored-candidates.json`이 바뀌면 중간 결과로 변환해 즉시 `server.partial_result`를 전송한다.
- 프로젝트 목록, 저장 결과, 보고서, 운영체제 폴더 열기 기능을 제공한다.
- 완료·실패·취소·서버 종료 시 자식 프로세스와 전용 브라우저 자원을 정리한다.

### 백엔드가 하지 않는 일

- YouTube DOM을 직접 파싱하지 않는다.
- 후보 검색어를 스스로 결정하지 않는다.
- 댓글 합계나 평균 조회수를 JavaScript로 재계산하지 않는다.
- PASS 조건을 임의로 완화하지 않는다.
- 사용자의 일반 Chrome이나 기본 Chrome 프로필을 사용하지 않는다.

이 경계를 두어 오케스트레이션 코드와 조사·판정 정책을 분리한다. 조사 정책은 `SKILL.md`, 결정론적 계산은 Python, 실행 제어는 Node에 위치한다.

## HTTP API

| 메서드·경로 | 용도 | 주요 응답 |
|---|---|---|
| `GET /api/health` | Codex CLI, Browser Harness, Chrome, 작업공간 준비 상태 확인 | 버전, 준비 여부, 경로, 활성 실행 ID |
| `GET /api/projects` | 저장된 프로젝트 목록 조회 | `project.json` 요약 목록 |
| `GET /api/projects/:id` | 프로젝트 메타데이터와 가장 최신 결과 조회 | 프로젝트와 누적 결과 |
| `GET /api/projects/:id/report` | 생성된 HTML 보고서 제공 | `influencer-report.html` |
| `POST /api/projects/:id/open-folder` | 운영체제 파일 탐색기로 프로젝트 폴더 열기 | 실제 프로젝트 경로 |
| `POST /api/examples` | 조사 요청 예시를 Codex로 생성 | 실행 ID와 SSE 주소 |
| `POST /api/criteria` | 자연어 요청을 구조화된 조건으로 변환 | 실행 ID와 SSE 주소 |
| `POST /api/runs` | 신규 조사 또는 기존 프로젝트 추가 조사 시작 | 실행·프로젝트 ID, 경로, SSE 주소 |
| `GET /api/runs/:id/events` | 실행 JSONL과 서버 이벤트 구독 | `text/event-stream` |
| `GET /api/runs/:id` | 현재 실행 상태 조회 | 상태, 결과, 오류, 프로젝트 정보 |
| `DELETE /api/runs/:id` | 실행 취소 | 보존된 부분 결과와 취소 상태 |

요청 본문은 32KiB로 제한한다. 조사 문장은 2~8,000자이며, 동시에 활성화할 수 있는 조사 프로젝트는 하나다. 그 프로젝트 안에서만 검증 워커를 최대 2개로 제한해 병렬 실행한다.

## 세 종류의 Codex 실행

Node 서버는 모든 작업을 같은 권한으로 실행하지 않는다.

| 실행 종류 | 엔드포인트 | 샌드박스 | 네트워크 | 출력 스키마 |
|---|---|---|---|---|
| 요청 예시 생성 | `/api/examples` | `read-only` | 사용하지 않도록 프롬프트로 제한 | `example-schema.json` |
| 조건 구조화 | `/api/criteria` | `read-only` | 사용하지 않도록 프롬프트로 제한 | `criteria-schema.json` |
| 실제 조사 워커 | `/api/runs` | 워커 폴더 기준 `workspace-write` | 명시적으로 허용 | `worker-result-schema.json` |

세 실행 모두 `codex exec --json --ephemeral`을 사용하고 마지막 구조화 응답을 별도 JSON 파일로 받는다. 조건 구조화와 예시 생성은 조사와 분리되어 있으며, 사용자가 조건을 승인한 뒤에만 네트워크가 필요한 실제 조사가 시작된다.

## 실제 조사 실행의 생명주기

```mermaid
sequenceDiagram
    autonumber
    participant UI as 로컬 UI
    participant Node as Node 서버
    participant Chrome as Headless Chrome × 2
    participant BH as Browser Harness × 2
    participant Codex as Codex 워커 × 2
    participant Scorer as score_candidates.py
    participant Project as 프로젝트 폴더

    UI->>Node: POST /api/runs
    Node->>Project: project.json 생성 또는 기존 프로젝트 로드
    Node->>Chrome: 워커별 격리 프로필로 Headless Chrome 시작
    Chrome-->>Node: 임의 CDP 포트
    Node->>BH: 실행별 환경으로 데몬 초기화·연결 검사
    Node->>Codex: 서로 다른 검색 축·조건·격리 worker 폴더 전달
    Node-->>UI: SSE server.started

    loop Codex JSONL과 산출물 변화
        Codex-->>Node: stdout JSONL 이벤트
        Node-->>UI: 원본 이벤트와 server.stage
        Codex-->>Node: worker-local candidates.json shard 갱신
        Node->>Project: shard 중복 제거 후 candidates.json 단일 갱신
        Node->>Scorer: 누적 후보 계산
        Scorer->>Project: scored-candidates.json 완전 교체
        Node-->>UI: server.partial_result
    end

    Codex-->>Node: worker-result-schema에 맞는 완료 상태
    Node->>Project: HTML 1회 생성·검수, final-result.json 병합, project.json 상태 갱신
    Node->>BH: 실행별 런타임 정리 요청
    Node->>Chrome: 전용 프로세스 종료
    Node-->>UI: server.result, server.completed
```

Node는 Codex JSONL 이벤트와 이번 실행에서 실제로 변경된 산출물을 함께 본다. 추가 조사 전에 이미 있던 파일은 새 단계 완료로 취급하지 않으며, 워커 shard를 병합한 뒤 서버가 스코어러·렌더러를 성공적으로 실행하고 해당 파일이 변경돼야 단계를 완료한다.

## 실행별 브라우저 격리

실제 조사를 시작할 때마다 `assets/ui/runs/research-.../workers/worker-N/.browser-harness/` 아래에 다음 워커 전용 자원을 최대 2세트 만든다.

```text
.browser-harness/
├─ chrome-profile/   # 실행별 Chrome 사용자 데이터
├─ runtime/          # Browser Harness 데몬 엔드포인트, Windows
├─ tmp/              # 실행별 임시 파일
└─ agent-workspace/  # Browser Harness 기록·작업 공간
```

macOS에서는 데몬 엔드포인트의 경로 길이와 소켓 제약을 피하려고 `/tmp/youtube-bh-*` 런타임 폴더를 사용할 수 있다.

브라우저 연결 과정은 다음과 같다.

1. 설치된 Chrome 실행 파일을 운영체제별 표준 위치에서 찾는다.
2. `--headless=new`, `--remote-debugging-address=127.0.0.1`, `--remote-debugging-port=0`으로 시작한다.
3. Chrome이 전용 프로필에 기록한 `DevToolsActivePort`를 읽는다.
4. CDP 주소를 `BU_CDP_URL`로 Browser Harness에 전달한다.
5. `BH_HOME`, `BH_RUNTIME_DIR`, `BH_TMP_DIR`, `BH_AGENT_WORKSPACE`, `BU_NAME`을 실행별 값으로 고정한다.
6. 간단한 `page_info()` 호출로 데몬과 Chrome 연결을 검사한 후에 Codex를 시작한다.
7. 완료·실패·취소 시 Browser Harness 런타임과 Chrome 프로세스를 정리한다.

따라서 조사 브라우저는 화면에 창을 띄우지 않고 사용자의 일반 Chrome 세션, 쿠키, 열린 탭과 분리된다.

## 파일 기반 데이터 파이프라인

프로젝트 하나는 여러 조사 묶음을 실행해도 같은 폴더를 계속 사용한다.

```text
projects/<project-id>/
├─ project.json
├─ candidates.json
├─ scored-candidates.json
├─ influencer-report.html
└─ final-result.json
```

| 파일 | 작성 주체 | 역할 |
|---|---|---|
| `project.json` | Node 서버 | 요청·확정 조건, PASS 목표, 실행 이력, 현재 상태, 후보·PASS 수를 보존하는 프로젝트 매니페스트 |
| `candidates.json` | Node 서버 | 두 Codex 워커의 임시 shard를 URL·채널명으로 중복 제거한 누적 원시 후보 원장 |
| `scored-candidates.json` | `score_candidates.py` | 원시 후보 전체에 계산값과 필수 게이트 판정을 추가한 기준 결과 |
| `influencer-report.html` | `render_report.py` | 계산 결과와 정성 근거를 사람이 읽는 단일 HTML로 변환한 보고서 |
| `final-result.json` | Node 서버 | 점수 결과를 UI 표시용으로 변환한 누적 결과와 조사 묶음별 최종 요약 |

핵심 데이터 흐름은 다음과 같다.

```text
YouTube 공개 근거
  → worker-1/candidates.json + worker-2/candidates.json
  → Node 단일 병합 → projects/.../candidates.json
  → score_candidates.py
  → scored-candidates.json
  → render_report.py
  → influencer-report.html
```

후보 한 명의 직접 검증이 끝날 때마다 해당 워커가 자기 shard 전체를 유효한 JSON 문서로 교체한다. Node 서버는 변경된 shard를 프로젝트 원장에 upsert하고 누적 전체를 다시 계산한다. `scored-candidates.json`의 내용 해시가 바뀌면 최신 중간 결과를 SSE로 보내므로 조사 묶음이 끝나기 전에도 UI에 새 PASS가 나타난다.

`final-result.json`은 서버가 이번 묶음의 점수 결과를 UI 형식으로 바꿔 누적한 파일이고, 수치 판정의 기준 원장은 `scored-candidates.json`이다. 저장된 프로젝트를 다시 열 때 Node는 점수 파일의 후보가 최종 결과보다 더 많으면 점수 파일에서 만든 최신 UI 결과를 우선한다.

## Python 판정·보고서 계층

`score_candidates.py`와 `render_report.py`는 Python 표준 라이브러리만 사용한다.

스코어러는 다음을 담당한다.

- 요청한 콘텐츠 유형의 최신 유효 영상 N개 선택
- 댓글 합계, 평균 댓글, 평균 조회수, 조회수 대비 댓글률 계산
- 구독자 범위, 수치 기준, 최근 업로드, 광고 경험, 근거 완전성 게이트 적용
- `PASS`, `NEAR MATCH`, `FAIL`, `UNVERIFIED` 판정
- 여섯 평가 항목이 모두 있을 때만 가중 추천 점수 계산

렌더러는 다음을 담당한다.

- 동적 문자열 HTML 이스케이프
- 검증된 YouTube HTTPS 주소만 활성 링크로 허용
- 모바일·인쇄 레이아웃을 포함한 자체 포함형 HTML 생성
- 상태 요약, 후보별 근거, 영상 수치, 광고 검증, 다음 행동 출력

판정 공식을 Node나 Codex 프롬프트에 중복 구현하지 않고 Python 한 곳에 둬 같은 입력에 같은 결과가 나오도록 한다.

## 프런트엔드 구조

프런트엔드는 별도 개발 서버나 번들 단계 없이 Node가 정적으로 제공하는 두 파일이 중심이다.

- `Influencer Finder.dc.html`: 화면 템플릿, 상태, API 호출, SSE 처리, 자동 추가 조사 정책
- `support.js`: `.dc.html`을 해석하고 React로 렌더링하는 생성된 DC 런타임

UI는 `fetch`로 REST 요청을 보내고 `EventSource`로 실행 이벤트를 구독한다. 다음 상태는 브라우저 메모리에 유지한다.

- 조건 입력·해석·승인 상태
- 현재 실행과 프로젝트 ID
- 후보 누적 목록과 PASS 수
- 파이프라인 단계와 최근 CLI 이벤트
- 자동 추가 조사 횟수와 무진행 연속 횟수
- 이전 묶음의 누적 실제 실행시간, 현재 묶음 시작 시각, 고정된 현재 묶음 예상시간

PASS 목표 미달 시 다음 조사 묶음을 시작하는 정책은 Node가 아니라 UI의 `continueUntilPassTarget()`에 있다. UI는 최대 20개 묶음 또는 신규 후보가 두 번 연속 나오지 않을 때 자동 반복을 멈춘다. Node는 UI가 요청한 각 묶음을 하나씩 실행하고 기존 프로젝트 후보를 제외 목록으로 만든다.

현재 `support.js`는 React·ReactDOM UMD를 `unpkg.com`에서 불러오고, 화면 CSS는 Google Fonts를 참조한다. 따라서 Node 백엔드와 프로젝트 데이터는 로컬이지만 UI 렌더링에는 현재 외부 정적 자산 요청이 일부 존재한다. 완전한 오프라인 UI가 필요하면 React UMD와 폰트를 번들 자산으로 바꾸어야 한다.

## 실행 상태와 영속성

상태는 메모리와 파일에 나뉜다.

| 상태 | 위치 | 서버 재시작 후 |
|---|---|---|
| 활성 자식 프로세스, SSE 리스너, 최근 이벤트 | Node 프로세스의 `runs` Map | 사라짐 |
| 프로젝트 조건·실행 이력·집계 | `project.json` | 유지 |
| 후보 원장·점수·보고서·최종 결과 | 프로젝트 폴더 | 유지 |
| 조사별 Browser Harness·Chrome 임시 자원 | `assets/ui/runs/research-*`와 임시 런타임 | 정상 종료 시 정리 |
| 조건 해석·예시 생성 출력 | `assets/ui/runs/criteria-*`, `example-*` | 파일로 남을 수 있음 |

서버 재시작 후 이전 SSE 스트림은 복구되지 않지만 프로젝트 목록과 완료·부분 산출물은 다시 읽을 수 있다. 즉, 실행 제어 상태는 일시적이고 조사 결과는 파일 기반으로 영속적이다.

실행시간은 `project.json.executions`의 각 `started_at`부터 `finished_at`까지를 합산한다. 묶음 사이에 사용자가 멈춰 있던 시간은 포함하지 않는다. 실행 중인 묶음은 저장된 이전 묶음 합계에 현재 실행 경과만 더한다. 이번 묶음 예상은 최근 완료 묶음 최대 3개의 중앙값이며, 시작 후에는 매초 뒤로 밀지 않는다. 실제 경과가 예상을 넘으면 UI는 `예상 초과 · 진행 중`으로 표시한다.

## 안전 경계

- 서버는 `127.0.0.1`에만 바인딩한다.
- 정적 파일 요청은 `assets/ui` 바깥으로 나가지 못하도록 해석된 경로를 검사한다.
- 프로젝트 ID에서 경로 구분자와 금지 문자를 거부하고 최종 경로가 `projects` 안인지 다시 확인한다.
- 프로젝트 매니페스트는 임시 파일 작성 후 이름 변경 방식으로 교체한다.
- 조사 프로젝트는 한 번에 하나만 허용하고 그 안의 검증 워커는 최대 2개로 고정한다.
- 조건 해석과 예시 생성은 `read-only`, 실제 조사만 작업공간 쓰기와 네트워크를 허용한다.
- Headless Chrome은 실행별 프로필과 임의의 로컬 CDP 포트를 사용한다.
- CAPTCHA, 로그인, 비밀번호, MFA는 우회하지 않고 검증 불가로 처리하도록 스킬 지침에서 제한한다.
- 취소 시 이미 저장된 프로젝트 후보·점수는 보존하고 실행 프로세스와 전용 브라우저만 종료한다.

로컬 전용 서버이므로 인증, 다중 사용자 격리, 원격 배포, 장기 작업 큐를 제공하지 않는다. 다른 컴퓨터에 공개하는 서비스로 확장하려면 인증·CSRF 방어·작업 큐·영속 이벤트 저장·비밀 관리·사용자별 프로젝트 격리가 별도로 필요하다.

## 시작 경로와 의존성

사용자는 스킬 루트의 얇은 운영체제별 런처를 실행한다.

```text
Windows: scripts/start_ui.ps1
macOS:   scripts/start_ui.sh
```

런처 체인은 다음과 같다.

```text
scripts/start_ui.*
  → CODEX_UI_WORKSPACE를 스킬 루트로 설정
  → assets/ui/start-ui.*
      → 기존 /api/health 확인
      → Node.js·Codex CLI 확인
      → Browser Harness 최초 설치·Codex 스킬 등록
      → 브라우저에서 로컬 UI 열기
      → node assets/ui/server.js를 포그라운드 실행
```

런타임 의존성은 다음과 같다.

- Node.js: 로컬 HTTP·SSE·프로세스 오케스트레이션
- 로그인된 Codex CLI: 조건 해석과 조사 에이전트 실행
- Python 3: 스코어러와 HTML 렌더러 실행
- Chrome: 실행별 Headless 조사 브라우저
- Browser Harness: Chrome 제어와 화면 검증
- `uv`: Browser Harness가 없을 때 사용자 계정의 격리 환경에 최초 설치

Windows와 macOS 런처는 Browser Harness가 없을 때만 최신 CLI를 설치하고 Codex용 `browser-harness` 스킬을 사용자 스킬 폴더에 등록한다. Node.js와 Codex CLI는 자동 설치하지 않는다.

## 변경 시 책임 위치

| 변경하려는 내용 | 수정 위치 |
|---|---|
| 조사 원칙, 광고 검증 순서, 필수 게이트 의미 | `SKILL.md`, 필요 시 `references/` |
| 입력 조건 필드 | `criteria-schema.json`, 조건 프롬프트, UI 표시 로직 |
| 최종 UI 후보 필드 | `result-schema.json`, Node 변환 함수, UI 정규화 로직 |
| 계산식·PASS 판정 | `score_candidates.py` |
| HTML 보고서 내용·디자인 | `render_report.py` |
| REST·SSE·프로세스·파일 감시 | `server.js` |
| Chrome 시작 옵션·실행 격리 | `background-browser.js` |
| 화면·자동 추가 조사 정책 | `Influencer Finder.dc.html` |
| 설치·시작 경험 | `scripts/start_ui.*`, `assets/ui/start-ui.*`, `setup_browser_harness.*` |

스키마 필드를 바꿀 때는 한 파일만 수정하면 안 된다. 조건 스키마, Codex 출력 스키마, Node의 변환, UI의 정규화, Python 입력 형식이 연결되어 있으므로 해당 경계를 함께 검토해야 한다.

## 관련 문서와 구현

- [유튜버 찾기 빠른 사용법](./find-youtube-influencers-quick-start.md)
- [유튜버 찾기 스킬 진행 순서](./find-youtube-influencers-sequence-diagram.md)
- [스킬 본문](../SKILL.md)
- [조사 기록 및 출력 스키마](../references/output-schema.md)
- [로컬 Node.js 서버](../assets/ui/server.js)
- [전용 Headless Chrome 관리자](../assets/ui/background-browser.js)
- [로컬 조사 UI](../assets/ui/Influencer%20Finder.dc.html)
- [판정 스크립트](../scripts/score_candidates.py)
- [HTML 보고서 렌더러](../scripts/render_report.py)
