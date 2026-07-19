# 유튜버 찾기 스킬 진행 순서

이 문서는 `find-youtube-influencers` 스킬이 사용자 요청을 조사 조건으로 바꾸고, 실제 YouTube 공개 정보를 검증해 최종 보고서를 만드는 과정을 설명한다.

## 전체 시퀀스

```mermaid
sequenceDiagram
    autonumber
    actor User as 사용자
    participant UI as 로컬 조사 UI
    participant Server as UI 실행 서버
    participant Codex as Codex CLI<br/>find-youtube-influencers
    participant Browser as Browser Harness<br/>전용 Headless Chrome
    participant Web as 공개 웹·YouTube
    participant Files as 프로젝트 폴더
    participant Scorer as score_candidates.py
    participant Renderer as render_report.py

    User->>UI: 상품과 유튜버 조건을 자연어로 입력
    UI->>Server: POST /api/criteria
    Server->>Codex: 읽기 전용 조건 구조화 실행
    Codex-->>Server: confirmation_message + criteria
    Server-->>UI: JSONL/SSE로 조건 확인 결과 전달
    UI-->>User: 적용 조건과 가정 표시
    User->>UI: 조건 승인 후 조사 시작

    UI->>Server: POST /api/runs
    Server->>Files: projects/{project-id}/ 생성<br/>project.json 초기화
    Server->>Browser: 실행 전용 브라우저와 격리된 데몬 시작
    Server->>Codex: 확정 조건·프로젝트 경로·브라우저 환경 전달

    Codex->>Browser: 여러 검색 축으로 초기 후보 탐색
    Browser->>Web: 상품·리뷰·사용 상황·협찬 키워드 검색
    Web-->>Browser: 후보 채널·영상 발견 단서
    Browser-->>Codex: 중복 제거용 채널 URL과 이름

    loop 한 조사 묶음에서 신규 후보 최대 5명
        Codex->>Browser: 후보 채널과 최신 영상 직접 검증
        Browser->>Web: 채널·영상·설명란·자막·광고 표시 열기
        Web-->>Browser: 구독자·게시일·조회수·댓글·광고 근거
        Browser-->>Codex: 실제 URL과 공개 근거 반환
        Codex->>Files: candidates.json에 후보 1명 누적 저장
        Codex->>Scorer: 누적 candidates.json 계산 요청
        Scorer->>Files: scored-candidates.json 완전 교체
        Server->>Files: 새 후보와 점수 파일 감시
        Files-->>Server: 현재 후보·PASS 수
        Server-->>UI: server.partial_result SSE
        UI-->>User: 조사 중에도 새 PASS 즉시 표시
    end

    Codex->>Renderer: 누적 점수 JSON으로 HTML 생성
    Renderer->>Files: influencer-report.html 저장
    Codex->>Browser: 생성된 HTML을 실제 화면으로 검수
    Browser-->>Codex: 제목·집계·링크·모바일 레이아웃 확인
    Codex->>Files: final-result.json 저장
    Codex-->>Server: 구조화된 최종 배치 결과 반환
    Server->>Browser: 전용 브라우저·데몬 정리
    Server-->>UI: server.completed SSE

    UI->>UI: 누적 PASS 수와 목표 result_count 비교
    alt PASS 목표 달성
        UI-->>User: 결과 화면과 HTML 보고서 제공
    else 새 고유 후보가 2회 연속 없거나 안전 한도 도달
        UI-->>User: 부족한 PASS 수와 중단 이유 표시
    else PASS 목표 미달
        UI->>Server: 같은 프로젝트로 다음 추가 조사 요청
        Server->>Files: 기존 후보 URL·이름을 제외 목록으로 사용
        Note over Server,UI: 새 후보 묶음부터 위 조사·검증·저장 순서를 반복
    end
```

## 후보 한 명이 결과 화면에 추가되는 체크포인트

전체 후보 조사가 끝날 때까지 기다리지 않는다. 후보 한 명을 검증할 때마다 아래 순서를 완료해야 UI에 그 후보가 나타난다.

```mermaid
sequenceDiagram
    autonumber
    participant Codex as Codex 조사 실행
    participant Browser as Browser Harness
    participant YouTube as YouTube 공개 페이지
    participant Candidates as candidates.json
    participant Scorer as score_candidates.py
    participant Scored as scored-candidates.json
    participant Server as UI 실행 서버
    participant UI as 결과 화면

    Codex->>Browser: 채널과 요청 유형의 최신 N개 영상 확인
    Browser->>YouTube: 공개 수치와 광고 경험 4개 공개 단계 검사
    YouTube-->>Browser: 근거 또는 확인 불가 사유
    Browser-->>Codex: 후보 원시 레코드
    Codex->>Candidates: 누적 JSON을 완전한 문서로 교체
    Codex->>Scorer: 누적 전체 재계산
    Scorer->>Scored: PASS·NEAR MATCH·FAIL·UNVERIFIED 저장
    Server->>Scored: 변경 감지 및 유효성 확인
    Server-->>UI: server.partial_result
    UI-->>UI: 기존 후보와 병합하고 새 PASS 표시
```

## 광고 경험 검증 순서

광고 경험은 검색 결과의 문구만으로 판정하지 않는다. 실제 영상마다 다음 공개 단계를 순서대로 확인한다.

1. 영상 제목의 명확한 광고 표기와 부정 문맥을 확인한다.
2. YouTube의 `유료 프로모션 포함` 표시를 확인한다.
3. `더보기`로 펼친 설명란 전체를 확인한다.
4. 공개 자막 또는 영상 안의 배너·타이틀카드·화면 문구를 확인한다.
5. 영상 URL, 근거 출처, 실제 문구, 대가 유형, 확인일을 저장한다.
6. 확인 결과를 다음 중 하나로 기록한다.

| 상태 | 의미 |
|---|---|
| `VERIFIED_PAID` | 금전 광고 근거 확인 |
| `VERIFIED_IN_KIND` | 제품·서비스 제공 또는 대여 근거 확인 |
| `VERIFIED_COMMERCIAL` | 상업 관계는 확인했지만 대가 유형은 알 수 없음 |
| `LIKELY_COMMERCIAL` | 모호한 신호만 있어 수동 검토 필요 |
| `NO_PUBLIC_EVIDENCE` | 모든 공개 단계를 확인했지만 근거를 찾지 못함 |
| `UNVERIFIED` | 접근·재생·자막 등 한 단계 이상이 막혀 판정 불가 |

`NO_PUBLIC_EVIDENCE`는 “확인한 공개 범위에서 근거를 찾지 못했다”는 뜻이지, 광고 경험이 전혀 없다는 뜻은 아니다.

## 판정과 반복 규칙

- `result_count`는 단순 반환 행 수가 아니라 확보해야 하는 `PASS` 목표 수이며 최대 5다.
- 한 조사 묶음은 신규 후보를 최대 5명 직접 검증한다.
- 필수 조건은 추천 점수로 상쇄하지 않는다.
- 일반 영상과 Shorts는 같은 표본에 섞지 않고 별도 코호트로 계산한다.
- 필요한 영상 N개 또는 정확한 공개 수치가 부족하면 부분 합계나 0으로 채우지 않는다.
- 목표 미달이면 같은 프로젝트를 재사용하고 기존 채널을 제외해 다음 묶음을 실행한다.
- 새 고유 후보가 두 번 연속 없거나 최대 20개 묶음에 도달하면 자동 조사를 멈춘다.
- CAPTCHA, 로그인, 비밀번호, MFA가 필요하면 우회하지 않고 `UNVERIFIED` 또는 오류로 기록한다.

## UI 상태와 산출물

| 진행 상태 | 실제 완료 기준 | 주요 산출물 |
|---|---|---|
| `criteria` | 자연어 요청을 필수 게이트로 구조화 | 확정 `criteria` |
| `discovery` | 공개 검색으로 중복 제거 후보를 확보 | 후보 발견 목록 |
| `verification` | 실제 채널·영상 페이지에서 수치와 근거 확인 | 후보 원시 레코드 |
| `scoring` | 스코어러가 누적 후보 전체를 계산 | `scored-candidates.json` |
| `reporting` | HTML 생성과 브라우저 검수 완료 | `influencer-report.html` |
| `complete` | 최종 JSON과 HTML 존재를 확인 | `final-result.json` 포함 전체 결과 |
| `error` | 실제로 더 진행할 수 없는 오류 발생 | 원인과 보존된 부분 결과 |

프로젝트 파일은 배치별 하위 폴더로 나누지 않고 `projects/<project-id>/` 하나에 누적한다.

```text
projects/<project-id>/
├─ project.json
├─ candidates.json
├─ scored-candidates.json
├─ influencer-report.html
└─ final-result.json
```

## 중단과 다시 조사

```mermaid
sequenceDiagram
    autonumber
    actor User as 사용자
    participant UI as 로컬 조사 UI
    participant Server as UI 실행 서버
    participant Codex as Codex CLI 자식 프로세스
    participant Browser as 전용 Browser Harness
    participant Files as 프로젝트 폴더

    User->>UI: 조사 중지 또는 중지 후 다시 조사
    UI->>Server: DELETE /api/runs/{run-id}
    Server->>Files: 현재까지 생성된 후보·점수 결과 반영
    Server->>Codex: 실행 중인 자식 프로세스 종료
    Server->>Browser: 전용 데몬·Headless Chrome 정리
    Server->>Files: project.json 실행 상태를 cancelled로 기록
    Server-->>UI: server.cancelled SSE
    alt 조사 중지만 선택
        UI-->>User: 보존된 중간 결과 표시
    else 다시 조사 선택
        UI-->>User: 기존 요청을 복제한 조건 수정 화면 표시
    end
```

## 관련 구현

- [유튜버 찾기 빠른 사용법](./find-youtube-influencers-quick-start.md)
- [전체 구조와 로컬 Node.js 백엔드 아키텍처](./find-youtube-influencers-architecture.md)
- [스킬 본문](../SKILL.md)
- [출력·상태 스키마](../references/output-schema.md)
- [UI 실행 서버](../assets/ui/server.js)
- [로컬 조사 UI](../assets/ui/Influencer%20Finder.dc.html)
- [판정 스크립트](../scripts/score_candidates.py)
- [HTML 보고서 렌더러](../scripts/render_report.py)
