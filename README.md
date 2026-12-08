# botstudio-runtime

[![CI](https://github.com/enwn00/botstudio-runtime-public/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/enwn00/botstudio-runtime-public/actions/workflows/test.yml)

> **전체에서 맡는 일**
> - 봇 스튜디오(시나리오 + 문서 답 챗봇을 만드는 도구)에서 **대화 실행 서비스**를 맡습니다 — 고객의 말을 받아 시나리오를 실행하거나 문서에서 근거를 찾아 답합니다.
> - 설계 서비스(`botstudio-api`)가 보낸 **릴리스**(공개한 것만 묶은 스냅샷)만 보고 대화합니다.
> - 근거가 없으면 답하지 않고, 시나리오 도중 딴 질문에 답한 뒤 하던 일로 돌아옵니다.
>
> 전체 구조 · 띄우는 법 · 잰 값은 [botstudio-docker README](https://github.com/enwn00/botstudio-docker-public#readme)에 있습니다.

봇 스튜디오의 대화 실행 서비스입니다. 공개된 봇으로 고객과 대화합니다 — 고객 말을 알아듣고, 시나리오를 실행하고, 지금 기다리는 것을 돌려줍니다.

- Node.js 26 · TypeScript(빌드 없이 그대로 실행) · Fastify 5 · MySQL
- 설계 서비스(`botstudio-api`)의 DB 를 읽지 않습니다. 설계 서비스가 넘겨준 **공개 스냅샷**만 봅니다.
- 왜 따로 뗐는지, 서비스 사이의 계약이 무엇인지는 `botstudio-docker/docs/설계_MSA_전환.md` 에 있습니다.
- 함께 띄우는 법은 `botstudio-docker` 저장소의 README 를 봅니다. http://localhost:8300

## API

### 대화 API — 챗봇 페이지가 부른다

| 메서드 | 경로 | 내용 |
|---|---|---|
| GET | `/v1/bots` | 대화할 수 있는 봇(지금 릴리스에 흐름이 있는 봇) |
| GET | `/v1/bots/{botId}` | 채팅창을 그리는 데 필요한 것만: 이름, 릴리스, 스킨, 인트로 |
| POST | `/v1/bots/{botId}/sessions` | 대화 시작. `sessionId` 와 지금까지의 메시지, 기다리는 것 |
| POST | `/v1/sessions/{sessionId}/input` | 고객의 입력 한 번. 지금까지의 메시지 전체, 기다리는 것, 진행 중인 흐름이 없는지(`ended`), 시나리오를 끝까지 마쳤는지(`closed` — 문서 답처럼 한 번 답하고 만 것은 아니다), 상담사에게 넘기며 끝났는지(`handoff` — 시나리오 안의 상담사 연결도 센다. 대화 기록의 결과도 이것으로 「상담사 연결」이 된다) |
| GET | `/v1/media?u=…&s=…` | 이미지 대신 받기 — 목록 · 웹 콘텐츠의 바깥 이미지를 실행 서비스가 받아 같은 출처로 내준다. 응답 메시지 안의 이미지 주소가 모두 이 꼴이다(`src/fetch/media.ts`). **실행 서비스가 서명한 주소만** 받고(틀리면 404), png · jpeg · gif · webp · avif 만(SVG 는 502), 5초 · 3MB, 공인 주소만(사설 주소는 `FETCH_PRIVATE_HOSTS` 의 호스트만). `cache-control: public, max-age=86400` · `content-security-policy: default-src 'none'; sandbox`. 서명에는 만료가 없고 열쇠는 `INTERNAL_SECRET` 에서 갈라 쓴다 — 내부 비밀을 바꾸면 이미 열려 있던 화면의 이미지만 깨진다(응답을 다시 받으면 새 열쇠로 서명된다) |
| GET | `/v1/openapi.json` | 이 API 의 계약 문서(OpenAPI 3.1). `test/openapi.test.ts` 가 실제 응답을 이 문서의 스키마로 검사한다 — 응답 모양을 바꾸면 문서도 고쳐야 테스트가 통과한다 |
| GET | `/health` | 상태. `knowledge` 에 임베딩 · 답 방식(바깥 모델인지 키 없는 모드인지), 근거 기준, 오늘의 사용량 · 상한(`usage`) |

입력(`type`): `text`(`text`) · `choice`(`label`) · `form`(`values`) · `form_exit` · `form_options`(`field`, `values`) · `send_code`(`field`, `phone`) · `check_code`(`field`, `code`) · `pick`(`index`)

- API 선택지(`form_options`): 보기를 API 도구로 불러오는 선택 항목(`fields[].remote`)은 화면이 지금 폼 값으로 조회하고, 결과는 폼 메시지의 `remote[항목]`(`wait` · `ok` · `empty` · `error`)으로 옵니다. 서버는 폼 값 · 변수를 바꾸지 않고 결과만 보관합니다(10분, 폼 하나에 30번까지 — 넘으면 `retry: false`). 제출할 때 고른 값이 보관한 목록(낡았으면 다시 부른 목록)에 있는지 다시 보고, 표시명(`{key}_label`)은 그 목록에서 정합니다(`src/engine/engine.ts` `loadOptions` · `remoteChecked`). 닫힌 폼에는 닫힌 까닭 `closedBy`(`done` · `exit` · `check_fail` · `verify_fail` · `abandoned`)가 실립니다

- 응답에는 그래프, 실행 기록, 지나간 노드, 상담사에게 넘긴 값이 들어가지 않습니다. 엔진이 시나리오를 만든 사람에게 하는 안내(출구가 비어 있다 등)는 고객용 문장으로 바꿔 보냅니다.
- 대화는 **시작할 때의 릴리스**로 끝까지 갑니다. 도중에 새로 공개돼도 하던 대화는 바뀌지 않습니다.
- 상태 코드: 없는 봇 · 대화 · 주소 404, 깨진 JSON · 빈 본문 400, 모양이 틀린 입력 422, 지금 받을 수 없는 입력(기다리는 폼이 없는데 폼을 냄) 409, 호출이 너무 잦음 429(`Retry-After` 헤더). 모두 `message` 에 사람이 읽을 문장이 있습니다.
- 호출 제한: 대화 API(`/v1/*`)만 고객 주소마다 1분에 `RATE_LIMIT_PER_MINUTE`번(기본 120)까지 받습니다. 이미지 대신 받기(`/v1/media`)는 따로 `MEDIA_RATE_LIMIT_PER_MINUTE`번(기본 600 — 목록 하나에 이미지가 20장일 수 있어서)까지 셉니다. 내부 API · `/health` 는 세지 않습니다. 프로세스 메모리에 세므로 여러 대를 띄우면 대마다 따로 셉니다.
- 입력 폼은 서버가 다시 검사합니다: 고르는 항목은 보기 안의 값만 받고, 휴대폰 인증은 인증번호를 받은 번호와 낸 번호가 같아야 통과합니다.
- 날짜 · 시간 항목(`date` · `time`)은 고객이 말로 적은 것(「내일」 · 「오후 2시」)을 서버가 읽어 「11/29(일)」 · 「14:00」으로 남깁니다(`src/engine/when.ts`). 한국 시간 기준이고, 지난 날짜 · 읽지 못한 말 · 오전인지 오후인지 알 수 없는 시각(「2시」)은 받지 않고 다시 적게 합니다. 오늘 날짜 변수(`sys_today`)도 한국 날짜입니다.
- 입력 폼을 띄울 때, 항목의 변수에 대화에서 이미 받은 값(인텐트 슬롯 · 앞 단계에서 낸 값)이 있으면 `values` 에 미리 채워 보냅니다. 고르는 항목은 보기 안의 값만, 휴대폰 인증 · 사업자등록번호는 채우지 않습니다. 화면은 받은 `values` 를 처음 값으로 쓰고, 낼 때 그대로 다시 보냅니다.
- 휴대폰 번호 · 사업자등록번호는 가린 값만 대화 상태와 응답에 남깁니다. 인증번호는 인증할 때마다 새로 만들어 대조 값(HMAC)과 만료 시각(3분)만 둡니다. 문자를 실제로 보내지 못하는 동안은 그 번호를 고객 화면에 보여 주고(응답의 `verify.{항목}.testCode`), 그동안만 원문을 대화 상태에 함께 두었다가 인증을 마치거나 만료되면 지웁니다(`src/engine/context.ts` 의 `CODE_DELIVERY` — 발송기를 붙이면 원문은 상태에도 응답에도 남지 않습니다). 실행 기록에는 인증번호를 적지 않습니다. 인증번호를 보낸 번호는 열쇠로 만든 대조 값(HMAC)만 둡니다. 고객이 친 문장은 대화 내용이라 그대로 저장합니다.

### 내부 API — 설계 서비스만 부른다

`X-Internal-Secret` 헤더에 두 서비스가 나눠 가진 값(`INTERNAL_SECRET`)이 있어야 받습니다.

| 메서드 | 경로 | 내용 |
|---|---|---|
| PUT | `/internal/bots/{botId}/releases/{release}` | 공개 스냅샷 받기. 같은 릴리스를 다시 보내면 덮어씁니다 |
| GET | `/internal/bots/{botId}/release` | 지금 고객에게 나가는 릴리스 번호 |
| GET | `/internal/bots` | 가진 봇과 지금 릴리스 — 설계 서비스가 지운 봇을 찾아 내릴 때 본다 |
| DELETE | `/internal/bots/{botId}` | 봇 내리기 — 릴리스를 모두 지운다 |
| POST | `/internal/preview/sessions` · `/internal/preview/sessions/{id}/input` | 미리보기 대화(관리자 테스트 탭) — 초안 스냅샷과 시험 상황으로 같은 엔진을 돌리고, 실행 기록 · 변수 · 지금 노드를 함께 돌려준다. DB 에 남기지 않는다. `fetch: false` 면(읽기 전용 데모 — 설계 서비스가 붙인다) 바깥 가져오기를 하지 않고 이미지 주소도 서명하지 않는다 |
| POST | `/internal/preview/node` | 노드 하나의 미리보기(목록 · 웹 콘텐츠 · 입력 폼 · 차트 설정 창) — 저장하기 전의 설정(`node`)과 시험 값(`vars`, 목록이면 원본 변수에 보기 항목, 웹이면 주소의 변수)으로 고객에게 보일 메시지와 나간 출구. 출구는 따라가지 않는다. `fetch:false`(읽기 전용 데모)면 바깥 페이지 · 이미지를 가져오지 않는다 |
| POST | `/internal/preview/tool` | 등록 도구 시험 호출(목록 설정 창의 「도구로 불러오기」) — 저장된 봇 설정의 도구를 시험 값으로 실제로 부르고 결과 갈래 · 변수를 돌려준다(개인정보는 가려서 보낸다) |
| POST | `/internal/preview/options` | API 선택지 시험 호출(입력 폼 설정 창의 [시험 호출]) — 저장하기 전의 항목 설정(`field`)과 도구 입력마다의 시험 값(`inputs`)으로 꺼낸 보기 앞 10개 · 개수 · 상태(`ok` · `empty` · `error`와 까닭). 저장 · 횟수 셈 없음. `fetch:false` 면 예시 API 도구만 |
| POST | `/internal/preview/classify` | 문장 여러 개를 어디로 보낼지(의도 테스트 · 평가 세트 · 빠른 메뉴 확인). 언어 모델은 부르지 않는다 |
| POST | `/internal/preview/knowledge` | 검색 시험(지식 화면) — 찾은 조각마다 뜻 · 낱말 · 섞은 점수와 만든 답 |
| GET | `/internal/bots/{botId}/sessions?limit=30` | 대화 기록 목록 — 고객이 한 번이라도 입력한 대화를 최근에 바뀐 순으로(100개까지). 처음 한 말 · 지나간 흐름 · 결과(`waiting` · `done` · `handoff` · `doc` · `answered` · `missed` · `limited`) |
| GET | `/internal/sessions/{sessionId}` | 대화 하나 — 요약, 메시지(어디서 나온 답인지 `via` 포함), 실행 기록. 변수는 내보내지 않는다 |
| GET | `/internal/bots/{botId}/sessions/stats?days=7` | 최근 며칠(90일까지)의 대화를 결과별로 센 것과 **못 알아들은 말**(인텐트로도 문서로도 답하지 못한 고객의 말 — 개인정보를 가리고, 많이 나온 순으로 30개까지). 최근 1,000개까지 본다 |

릴리스를 받을 때 처음 보는 지식 조각을 임베딩해 둡니다. 임베딩을 못 하면 `503` 과 이유로 거절합니다 — 설계 서비스가 그 이유를 관리자 화면에 보여 주고 다시 보냅니다.

번호가 가장 큰 릴리스가 「지금 것」입니다. 늦게 도착한 옛 릴리스는 받아 두지만(그 버전으로 하던 대화가 있을 수 있어서) 지금 것을 바꾸지 않습니다.

## 구조

```
src/server.ts        시작점 — 환경 값, 저장소 열기, 서버 띄우기, 세션 정리 시작(무엇을 쓸지는 여기서만 정한다)
src/config.ts        환경 값 읽기 · 검사
src/app.ts           HTTP 경로와 입력 읽기(buildApp 이 저장소 · 비밀 · 호출 제한을 받는다)
src/rate-limit.ts    대화 API 호출 제한(고정 창)
src/session-sweeper.ts  오래된 대화 세션 정리
src/conversation.ts  입력 하나를 엔진에 넘기고, 고객 화면이 그릴 모양으로 바꾸기(이미지 주소는 여기서 서명한다)
src/render/          그리기 — 정리된 나무(rich: 화면에 넘기는 모양 · 이미지 서명), 목록(list: 항목 틀 정리 · {자리} 채우기 · CSS 범위 묶기)
src/snapshot.ts      공개 스냅샷의 모양 검사, 엔진용 봇으로 바꾸기
src/store/           저장소 — store(모양) · memory(테스트) · mysql
src/engine/          대화 엔진과 추론(아래 참고)
src/knowledge/       지식 검색 — 낱말 조각 · 개인정보 가리기(text), BM25, 임베딩(Voyage · 해시), 하이브리드 색인(search), 서비스(service)
src/llm/             답 만들기 — 근거로 답하기(claude · ollama · 조각 옮기기), 인텐트 보조(intent), 이어지는 질문 다시 쓰기(rewrite), 지시문(prompts). ollama.ts 는 셋을 Ollama(/api/chat, 생각 끔 · JSON 스키마)로
src/fetch/           바깥 주소 가져오기 — 안전한 가져오기(safe-fetch: 허용 호스트 · 사설 주소 · 리다이렉트 · 시간 · 크기 · 내용 종류), 이미지 대신 받기(media: 서명 · /v1/media)
src/preview.ts       미리보기 대화(관리자 테스트 탭)를 메모리에 잠깐 들고 있기
scripts/             평가 — 검색(eval-retrieval, 모델 안 부름) · 답(eval-answer, 진짜 모델 · --yes 필요) · 부하 시험 실행(loadtest.sh)
loadtest/            k6 부하 시험 스크립트 — 시나리오 턴(scenario.js) · 지식 질문(knowledge.js)
test/                대화 대조 · HTTP 계약 · 저장소 · 설계 서비스가 만든 스냅샷으로 하는 계약 · 추론 · 환경 값 · 호출 제한 · 세션 정리
docker/              개발용 이미지 · entrypoint
.github/workflows/   CI — 타입 검사 · 린트 · 테스트(MySQL 함께)
```

### 엔진에 대해

`src/engine/` 은 화면(브라우저)에 있던 엔진 · 추론 코드를 가져온 것입니다. 관리자 테스트 탭이 미리보기 대화를 부르게 바꾼 뒤(R4) **대화 엔진은 여기에만 있습니다.** 관리자 페이지에는 편집기가 쓰는 부분(그래프 · 노드 · 검사 규칙 · 엔터티 뽑기)만 사본으로 남았고, `botstudio-docker/scripts/check-shared-code.sh` 가 두 사본이 같은지 봅니다.

엔진은 문서 검색 · 언어 모델을 기다리므로 async 입니다. 「지금 처리하는 봇」과 지식은 `context.ts` 의 `AsyncLocalStorage` 에 두어, 기다리는 동안 들어온 다른 요청과 섞이지 않습니다.

### 목록 노드

설정은 `src/engine/list.ts` 가 한 모양(`ListSpec`)으로 읽습니다(관리자 페이지에 같은 사본, 설계 서비스의 `ListRules.php` 가 같은 저장 규칙).
- **옛 설정**(`source` · `title` · `columns` · `saveTo`, 틀 없음)은 그대로 돕니다: 옛 모양(앞 두 칸 굵게 · 나머지 작게), 출구 고름 · 0건, 고른 번호만 `saveTo` 에, 예약 목록의 말풍선.
- 데이터: 목록 변수(등록 도구 · 예시 도구가 담아 둔 것 — 칸은 도구 정의에서) 또는 직접 입력(필드 틀 + 항목 1~20개).
- 모양: 세로 목록 · 가로로 넘기기 · 바둑판(2~4칸). 항목 하나의 HTML 과 CSS 는 관리자가 쓴다. 틀은 parse5 로 읽어 남길 태그(div span p br b strong em i u small img ul ol li table … hr) · 속성(class, img 의 src · alt)만으로 나무를 새로 만들고, 값은 글자로만 넣는다(`src/render/list.ts`). `{칸}` 은 항목 값 → 전역 변수 → 빈 값, img src 는 항목 값만. CSS 는 주석을 걷고 검사한 뒤 다시 써서 선택자마다 `[data-lst="범위"]` 안으로 묶는다.
- 값 가공: 코드 값 바꾸기(표) · 금액 형식(쉼표 + 뒤에 붙일 글자) → `{칸_label}`. 보여 줄 개수(0 = 전부, 최대 20), 접기(세로 5개씩 · 바둑판 3줄씩)는 화면이 `fold` 대로.
- 누르면: 고르기(한 번, 「고름」 출구 · 고른 번호 · 누른 값 전부 `{접두어}_{칸}` · 값 → 변수 매핑 · 말풍선 켬/끔) · 링크 열기(새 창, 여러 번) · 보여 주기만. 비었을 때 · 불러오지 못했을 때 문구와 출구.
- 그린 결과(카드 · CSS · 행)를 대화 상태에 저장해, 나중에 그래프를 고쳐도 대화 기록이 그때 모습 그대로 보입니다. 이 기능 전의 대화(받은 항목만 있음)는 읽을 때 옛 모양으로 그립니다. 크기 상한: 카드 24KB · 행 16KB(넘치면 뒤 항목부터), 대화 하나 192KB(넘치면 오래된 목록의 카드부터 줄임). MySQL 에서는 그린 결과를 `sessions.rich` 칸에 따로 두어 대화 기록 목록 · 통계가 읽지 않습니다.

### 웹 콘텐츠 노드

페이지 링크나 붙여 넣은 HTML 에서 보여 줄 부분만 골라, 대화창 카드 또는 전체 화면 시트로 보여 줍니다. 설정은 `src/engine/web.ts`(관리자 페이지에 같은 사본, 설계 서비스의 `WebRules.php` 가 같은 저장 규칙).
- 가져올 곳: 주소로 가져오기(노드가 실행될 때 한 번, 캐시 없음) · 직접 입력(붙여 넣은 HTML, 20,000자까지). 주소의 `{변수}` 는 경로 · 질의에만 넣을 수 있고(스킴 · 호스트에는 못 넣음) 값은 `encodeURIComponent` 로 넣습니다. 가려 둔 값(`****`)이나 휴대폰 번호 · 사업자번호 같은 값은 주소에 넣지 않고 실패로 봅니다.
- 가져오기(`src/fetch/page.ts`): 안전한 가져오기의 웹 정책 — 공인 주소면 어디든(`WEB_ALLOWED_HOSTS` 로 좁힐 수 있음), 사설 주소는 `FETCH_PRIVATE_HOSTS` 의 곳만, 연결 3초 · 전체 8초 · 2MB, 내용 종류는 HTML(링크 자체가 이미지면 이미지 카드). 유튜브 주소는 가져오지 않고 영상 카드로. 헤드리스 브라우저는 쓰지 않습니다(본문을 나중에 불러오는 페이지는 직접 입력으로).
- 보여 줄 부분: CSS 선택자(태그 · `#id` · `.class` · `[속성]` · `[속성="값"]` 을 공백 · `>` · 쉼표로). 비우거나 못 찾으면 main → article → `[role=main]` → body.
- 무거운 문서: 읽기 전에 겹침 깊이를 재서(태그만 훑음) 1,500겹을 넘으면 읽지 않고, 읽기 · 정리는 작업 스레드(`src/render/web-run.ts`)에서 3초 안에 — 넘으면 스레드를 끝내고 「가져오지 못함」(까닭은 실행 기록). 그동안 다른 대화는 멈추지 않는다. 스레드 안의 걷기도 400겹을 넘는 곳은 되부르지 않고 글만 모은다. 붙여 넣은 HTML 도 같은 길.
- 정리(`src/render/web.ts`): 종류를 고르지 않고 규칙 하나 — 스크립트 · 스타일 · 메뉴 · 머리 · 바닥 · 폼 · iframe(유튜브 빼고) 은 통째로 지우고, 남길 태그(p br h1~h4 ul ol li strong b em i u a img table … hr)와 속성(a 의 href, img 의 src · alt)만으로 나무를 새로 만듭니다. 상대 주소는 원문 기준 절대 주소로, 공유 · 광고 · 댓글 묶음(class · id 의 낱말)은 지우고, 본문 첫 제목이 카드 제목과 같으면 지웁니다. 글자 12,000자 · 나무 40KB 를 넘으면 블록 경계에서 자르고 「일부만 표시」. 원문 HTML 은 어디에도 남기지 않습니다.
- 출구: 성공 · 가져오지 못함(사설 주소 · 시간 초과 · 크기 · 종류 · 4xx/5xx · 정리하고 나니 빈 것). 실패해도 고객 화면에는 「불러오지 못했어요」 카드(문구는 노드 설정)가 남고, 까닭은 실행 기록에만.
- 정리한 본문은 대화 상태에 저장해(MySQL 은 `sessions.rich` 칸) 대화 기록이 그때 모습 그대로 보입니다. 대화 하나의 그린 결과가 192KB 를 넘으면 오래된 본문부터 입구(제목 · 앞부분 · 원문 링크)만 남깁니다.
- 읽기 전용 데모의 테스트 대화 · 미리보기(`fetch:false`)는 주소로 가져오지 않습니다(붙여 넣은 HTML 은 보이되 이미지는 서명하지 않음).

### 차트 노드

도구가 담아 둔 목록 변수에서 가로축 칸 하나와 세로축 숫자 칸(계열) 1~3개를 골라 선 · 막대 차트로 보여 줍니다. 설정 · 검사는 `src/engine/chart.ts`(관리자 페이지에 같은 사본, 설계 서비스의 `ChartRules.php` 가 같은 저장 규칙).
- 응답은 HTML 이 아니라 데이터입니다: `{ type: 'chart', kind, title, desc, unit, labels, series: [{ label, color, values }], summary }`. 화면이 SVG 로 그리고 같은 값의 표를 늘 함께 둡니다. 색은 다섯 이름(blue · orange · green · purple · red)만 오고 실제 색은 화면이 정합니다.
- 값 읽기: 가로축은 글(100자, 휴대폰 · 사업자번호 꼴은 가림), 계열은 `1234` · `1,234` · `-3.5` 꼴만 숫자로. 못 읽은 값은 `null`(빈 점). 앞에서부터 `max`(1~60, 기본 31)개.
- 출구: 다음 · 0건(목록이 빔) · 불러오지 못함(목록 변수가 아님, 또는 모든 값을 못 읽음). 0건 · 불러오지 못함은 노드 문구(비우면 기본 문구)를 말합니다. 만드는 변수는 없습니다.
- `summary` 는 서버가 만드는 한 줄 요약(계열마다 가장 많은 · 가장 적은 값과 그 가로축) — 차트의 `aria-label` 과 말풍선 아래 글. 대화의 그린 결과가 192KB 를 넘으면 옛 차트는 요약만 남깁니다(`compacted`).
- 도구의 목록 출력은 60개까지 받습니다(목록 노드는 지금처럼 20개까지 그림). 예시 API 도구 「예시 · 일별 주문 수」(`sample_daily_orders`)가 어제까지 7일을 돌려줍니다.

### 입력 폼의 바깥 호출 — 제출 시 검증

확인 버튼을 누르면(항목 검사를 다 통과한 뒤) 등록 API 도구로 낸 값을 확인합니다. 설정은 폼 노드의 `check`(`src/engine/form.ts`, 설계 서비스의 `FormRules.php` 가 같은 저장 규칙), 판정은 `src/engine/engine.ts` 의 `submitForm`.
- 입력: 도구 입력 이름 → 이 폼의 항목(또는 앞에서 만든 대화 변수). 숨겨진 항목은 빈 값. 도구에 `raw`(원본 보내기)를 켜지 않았으면 가린 값을 보냅니다 — 항목의 마스킹 · 휴대폰 · 사업자등록번호, 그리고 언어 모델에 보낼 때와 같은 가리기(휴대폰 번호 · 이메일 …).
- 판정: 2xx 이고 `pass.path` 의 값이 `pass.value` 와 같으면 통과(경로를 비우면 2xx 면 통과) · 2xx 인데 다르거나 4xx 면 업무 실패 · 시간 초과 · 5xx · JSON 아님 · 허용 호스트 밖은 시스템 오류.
- 통과하면 `map` 대로 응답 값을 변수로 받고(값 500자) 「완료」. 통과하기 전에는 변수에 아무것도 넣지 않습니다.
- 업무 실패: 응답의 `messagePath` 문구(태그를 빼고 200자) 또는 정한 실패 문구를 보이고 폼이 남습니다(`field` 를 정했으면 그 항목 아래, 아니면 확인 버튼 위 — 응답의 `formError`). 마지막 두 번은 남은 횟수를 붙이고, `maxTries`(기본 5, 1~10)번이면 「검증 실패」 출구.
- 시스템 오류: 「지금은 확인할 수 없어요. 잠시 뒤 다시 눌러 주세요.」 — 업무 실패 횟수로 세지 않습니다. 까닭은 실행 기록에만. 다만 부른 횟수 전체(업무 실패 + 시스템 오류)가 폼 하나에서 15번이면 「검증 실패」 출구로 갑니다(바깥 API 가 죽어 있어도 끝없이 부르지 않게).
- 예시 API 도구(`src/engine/catalog.ts` 의 `SAMPLE_TOOLS` — 지금은 쿠폰 확인 하나)는 어느 봇이든 쓸 수 있고, 네트워크로 나가지 않고 실행 서비스 안의 흉내 응답(`src/fetch/sample-api.ts`, 주소 `https://sample-api.invalid/…`)으로 답합니다. 쿠폰 확인은 통과 · 2xx 실패 코드 · 404 · 500 · 시간 초과를 다 보여 줍니다. 흉내 응답은 이 목록의 도구만 탑니다 — 관리자가 등록한 도구가 같은 주소를 적으면(같은 id 라도) 평소처럼 허용 호스트 검사에서 막힙니다.

### 말 알아듣기 단계 — 고객 말이 인텐트 · 엔터티가 되기까지

앞 단계에서 알아들으면 뒤 단계는 부르지 않습니다. 뒤로 갈수록 넓게 알아듣지만 느리고 비쌉니다.

| 순서 | 단계 | 하는 일 | 켜는 법 | 비용 · 속도 |
|---|---|---|---|---|
| 1 | **자모 오타 맞춤** (`src/engine/typo.ts`) | 고객 말의 낱말이 봇 낱말(엔터티 값 · 동의어, 인텐트 예문의 낱말, 버튼 보기)에 그대로 없으면, 글자 수가 같은 봇 낱말 가운데 자모 거리가 가장 가까운 하나로 고칩니다. 킨치 → 치킨, 치낀 → 치킨, 떡복이 → 떡볶이, 냉고장 → 냉장고. 실행 기록에 「오타 맞춤: 킨치 → 치킨」 | 기본으로 켜짐. `TYPO_FIX=off` 로 끔 | 이 서비스 안에서 계산만 — 바깥 호출 없음, 말 하나에 0.04ms 안팎(낱말 100개 봇) |
| 2 | **낱말 비교 · 예문 임베딩 인텐트** (`src/engine/nlu.ts` · `src/knowledge/service.ts`) | 먼저 낱말(어간)끼리 예문과 견주고, 확신하지 못하면 엔터티 자리를 이름으로 바꾼 말투(「[메뉴] 시켰는데 안 와요」)를 예문 벡터와 견줍니다. 코사인 0.8 이상이면 확신 | `EMBEDDING_PROVIDER=ollama`(이 컴퓨터 Ollama 의 bge-m3) 또는 `voyage`. 기준은 `INTENT_EMBED_MIN`(기본 0.8) | 낱말 비교는 계산만. 임베딩은 고객 말 1번 임베딩(로컬 Ollama, 바깥으로 나가지 않음 — 하루 상한 `EMBEDDING_DAILY_LIMIT`) |
| 3 | **LLM 인텐트 보조** (`src/llm/intent.ts` · `ollama.ts`) | 낱말 · 임베딩 · 문서로도 못 알아들은 말을 언어 모델이 인텐트 목록 안에서 고릅니다. 고른 것은 바로 시작하지 않고 「혹시 ○○을 도와드릴까요?」로 되묻습니다. 시나리오 중간 · 지시 주입으로 보이는 말 · 봇이 모르는 낱말이 대부분인 말에는 부르지 않습니다 | `LLM_PROVIDER=anthropic`(키 필요) 또는 `ollama`(qwen3:8b). `LLM_INTENT_ASSIST=off` 로 끔 | 모델 1번 호출 — 수 초(1-2 평가, 로컬 Ollama 에서 부를 때마다 턴당 약 5.5초). 하루 · 대화 상한(`LLM_DAILY_LIMIT` · `LLM_SESSION_LIMIT`)에 셈 |

오타 맞춤의 규칙:
- 거리는 자모로 셉니다. 헷갈리기 쉬운 자모(ㄱ·ㄲ·ㅋ, ㄷ·ㄸ·ㅌ, ㅂ·ㅃ·ㅍ, ㅅ·ㅆ, ㅈ·ㅉ·ㅊ, ㅐ·ㅔ, 소리가 같은 받침, 받침이 빠지거나 붙음)는 1, 그 밖의 자모 바뀜은 2, 이웃한 두 글자의 자리 바뀜(킨치 ↔ 치킨 · 냉고장 ↔ 냉장고)은 1입니다. 글자를 넣거나 빼는 것은 오타로 보지 않습니다(치킨 ↔ 치킨집은 다른 말).
- 받아들이는 거리: 두 · 세 글자는 1(`TYPO_MAX_SHORT`), 네 글자 이상(`TYPO_LONG_FROM`)은 2(`TYPO_MAX_LONG`), 한 글자는 보지 않습니다(`TYPO_MIN_LEN`). 같은 거리의 후보가 둘 이상이면 고치지 않습니다.
- 그래서 「안녕」은 봇에 「안경」이 있어도 고치지 않습니다(ㄴ ↔ ㄱ 은 거리 2). 「배송지」 ↔ 「배송비」도 마찬가지입니다.
- 조사는 떼고 견주고, 고친 낱말의 받침에 맞게 붙입니다(킨치를 → 치킨을). 숫자 · 날짜 · 휴대폰 같은 엔터티 자리와 가린 표시(`[휴대폰 번호]`)는 건드리지 않습니다.
- 발화 나누기(인텐트 · 엔터티), 버튼 · 목록 대기 중의 고르기에 씁니다. 폼 칸 값(이름 · 주소)은 고객이 쓴 그대로 둡니다. 언어 모델 보조와 지시 주입 검사는 고치기 전 원문을 봅니다.
- 문서 쪽 「질문의 낱말이 문서에 있는가」(`src/knowledge/ground.ts`)도 같은 자모 거리를 씁니다 — 문서는 낱말이 많아 네 글자 이상만 봅니다(비빌번호 ↔ 비밀번호).
- 봇에 오타를 동의어로 하나하나 넣을 필요가 없습니다. 봇이 모르는 낱말(엔터티 · 예문 · 보기에 없는 말)의 오타는 고치지 못합니다.

### 시나리오 + 지식(RAG) — 고객의 말 한마디

(오타 맞춤 →) 보기 → 되물음 답 → 상담사 → 인텐트(확신, 낱말 비교 → 예문 임베딩) → **지식**(가리기 → BM25 + 임베딩 → RRF → 기준 → 언어 모델이 근거 조각만으로 답하고 인용, 인용이 없으면 버림) → 인텐트(되묻기 구간) → **인텐트 보조**(언어 모델이 목록 안에서 고르면 되묻기) → 「못 알아들었을 때」 흐름.
- 바로 앞이 문서 답이고 이번 말이 앞 말에 기대면(「그럼 판교점은요?」) 언어 모델이 검색어를 다시 씁니다.
- 한 입력 안에서 같은 질문은 한 번만 찾고 답합니다(말 나누기와 「문서 검색」 노드가 함께 씀).
- 키가 없으면 **키 없는 모드**로 돕니다(`/health` 의 `knowledge.fake` 가 `true`, `embedding` 이 `keyword`, `answer` 가 `extractive`).
  - 임베딩 없이 낱말(BM25)로만 찾고, 질문의 내용 낱말(묻는 말 · 보조 용언을 빼고 조사 · 어미를 뗀 것)이 조각에 충분히 있을 때만 답합니다 — 드문 낱말이 하나는 맞고 겹침이 0.3 이상.
  - 답은 조각 옮기기입니다. 가장 맞는 조각을 그대로 옮기고 근거로 답니다. 문장을 새로 짓지 않습니다.
  - 문서 제목만 묻는 넓은 질문(「환불 규정 알려줘」)에는 그 문서의 소제목을 안내합니다.
  - 뜻은 같고 낱말이 다른 질문(「차 가져가도 되나요」 → 주차)은 찾지 못합니다.
- `EMBEDDING_PROVIDER=ollama` 면 이 컴퓨터의 Ollama(기본 모델 bge-m3)로 뜻까지 찾습니다. 문서와 고객의 말이 바깥으로 나가지 않습니다. 언어 모델이 없으면 뜻이 가까운 것만으로는 답하지 않습니다 — 낱말 근거가 있거나 유사도가 기준 + 0.15 이상일 때만 조각을 옮깁니다.
- 수치는 `botstudio-docker/docs/평가_RAG_2026-11-19.md` 에 있습니다(키 없는 모드: 남겨 둔 질문 40개에서 맞는 근거로 답함 90% · 틀린 답 6.7% · 답하지 말 것을 거름 90%).

예시 도구(회원 찾기 등)의 결과는 아직 `src/engine/catalog.ts` 에 넣어 둔 값으로 동작합니다(실제 연동 전). 관리자가 등록한 API 도구는 정의대로 실제로 부릅니다 — 바깥 호출은 모두 `src/fetch/safe-fetch.ts` 를 거칩니다(허용 호스트만 · 리다이렉트마다 다시 검사 · 3초 · 1MB). 받아 온 목록은 20개 · 값 500자(주소 꼴 값은 자르지 않고 1,000자를 넘으면 빈 값) · 목록 하나 32KB 까지 남깁니다.

### 시간 제한의 순서

느린 모델(로컬 Ollama)이어도 고객 화면이 끊기기 전에 턴이 끝나야 한다. 안쪽 값이 바깥 값보다 늘 짧게 둔다.

| 순서 | 어디 | 값 |
|---|---|---|
| 1 | 실행 서비스 — 한 턴의 모델 대기 예산 `LLM_TURN_BUDGET_MS` | 25초 |
| 2 | 화면 → 실행 서비스 중계(챗봇 · 관리자의 Next rewrites, 설정하지 않은 기본 `proxyTimeout`) | 30초 |
| 2 | 설계 서비스 → 실행 서비스(관리자 테스트 탭 · 미리보기, `PreviewController::TIMEOUT_SECONDS`) | 30초 |

1 이 2 보다 짧아야 한다 — 검색 · 색인 · 저장에 쓰는 시간(보통 1초 안)이 그 차이 안에 든다. 예산을 늘리려면 2 의 두 값을 함께 늘린다. 모델 한 번의 상한 `LLM_TIMEOUT_MS` 는 예산보다 길어도 되고(예산이 먼저 끊는다), 짧으면 그 값이 먼저 끊는다.

## 명령

```bash
docker compose exec runtime npm test          # 테스트 (MySQL 저장소 테스트 포함)
docker compose exec runtime npm run typecheck
docker compose exec runtime npm run lint
```

```bash
docker compose exec runtime npm run eval:keyless        # 키 없는 모드의 답 평가(모델 · 바깥 호출 없음). EVAL_SET=heldout 이면 남겨 둔 질문 40개로
docker compose exec runtime npm run eval:retrieval      # 검색 평가(임베딩만 — VOYAGE_API_KEY 가 있으면 Voyage, 없으면 해시 벡터)
docker compose exec -e EVAL_EMBEDDER=ollama -e OLLAMA_URL=http://host.docker.internal:11434 runtime npm run eval:retrieval  # 이 맥의 Ollama(bge-m3) — 바깥으로 보내지 않음
docker compose exec -e EVAL_EMBEDDER=none runtime npm run eval:retrieval   # 임베딩 없이 낱말(BM25)로만 — 비교 기준
docker compose exec runtime npm run eval:answer -- --yes # 답 평가(진짜 모델을 질문 수만큼 부른다 — 돈이 든다)
```

```bash
scripts/loadtest.sh scenario   # k6 부하 시험 — scenario · search · search-bge · llm. 시험용 실행 서비스(:8390, 메모리 저장소)를 따로 띄워 재고 지운다
```

부하 시험의 조건 · 결과 · 읽는 법은 botstudio-docker 의 `docs/부하_시험_2026-12-04.md`.

`npm test` 에는 키 없는 모드의 **품질 회귀 테스트**(`test/keyless-quality.test.ts`)가 들어 있습니다. 평가 세트(기본 45개)에서 맞는 근거로 답한 비율이 68% 아래로 떨어지거나, 틀린 답이 2개를 넘거나, 답하지 말아야 할 질문에 답하면 실패합니다 — 검색 · 근거 규칙을 고치다 품질을 떨어뜨리면 CI 가 잡습니다.

실제 키(`ANTHROPIC_API_KEY` · `VOYAGE_API_KEY`)를 넣어 바깥 서비스를 부르는 일(평가 포함)은 **보류(사용자 지시로 비공개 유지)** 입니다. 고객의 말과 문서 조각이 바깥으로 나가기 때문입니다 — 지금은 키 없는 모드로만 확인합니다.

MySQL 저장소 테스트는 같은 DB 안의 **`test_` 로 시작하는 테이블**(`test_bot_releases` · `test_sessions` · `test_knowledge_vectors` · `test_daily_usage` · `test_schema_migrations`)을 쓰고, 끝나면 그 테이블을 비웁니다. 실제 대화가 든 `bot_releases` · `sessions` 는 건드리지 않습니다. (DB 계정이 `botstudio_runtime` 에만 권한이 있어 시험용 DB 를 따로 만들지 않았습니다.)

## 환경 값

| 이름 | 기본 | 뜻 |
|---|---|---|
| `INTERNAL_SECRET` | (필수, 16자 이상) | 설계 서비스와 나눠 가진 비밀 |
| `RUNTIME_DB_HOST` · `_PORT` · `_USER` · `_PASSWORD` · `_NAME` | `127.0.0.1` · `3306` · `runtime` · 빈 값 · `botstudio_runtime` | 이 서비스만 쓰는 MySQL |
| `STORE` | `mysql` | `memory` 면 DB 없이 메모리에만 둔다 |
| `RATE_LIMIT_PER_MINUTE` | `120` | 대화 API 를 고객 주소마다 1분에 몇 번까지 받을지. `0` 이면 끔 |
| `TRUST_PROXY_HOPS` | `0` | 앞에 둔 프록시 수. compose 는 챗봇 페이지(Next.js)를 거치므로 `1` |
| `SESSION_IDLE_HOURS` | `0` | 이 시간 동안 입력이 없던 대화 세션을 지운다. `0` 이면 지우지 않는다(대화 기록 서비스가 아직 없어 지운 대화는 다시 볼 수 없다) |
| `SESSION_SWEEP_MINUTES` | `10` | 오래된 세션을 몇 분마다 찾는지 |
| `RELEASE_KEEP` | `5` | 봇마다 남길 릴리스 수. 새 릴리스를 받을 때 그보다 오래된 것과, 남은 릴리스 어디에도 없는 조각의 벡터(만든 지 1시간이 넘은 것)를 지운다. 하던 대화가 묶인 릴리스는 남긴다. `0` 이면 지우지 않는다 |
| `ANTHROPIC_API_KEY` | 빈 값 | 있으면 Claude 로 답을 만든다. 없으면 조각 옮기기(찾은 조각을 그대로 옮김) |
| `LLM_PROVIDER` | 키가 있으면 `anthropic`, 없으면 `extractive` | 답 만드는 쪽 — `anthropic`(Claude) · `ollama`(OLLAMA_URL 의 Ollama, 클라우드로 나가지 않음) · `extractive`(조각 옮기기). 예전 이름 `fake` 도 `extractive` 로 읽는다. **Ollama 켜는 법:** 그 컴퓨터에서 `ollama pull qwen3:8b` → `.env` 에 `LLM_PROVIDER=ollama`(다른 컴퓨터면 `OLLAMA_URL` 도) → `docker compose up -d runtime`. Ollama 가 꺼져 있거나 늦으면 그 답만 조각 옮기기로 떨어진다(키 없는 모드와 같은 엄한 기준을 넘는 조각만, 까닭은 실행 기록에) |
| `LLM_MODEL` | `claude-opus-5-5` · Ollama 면 `qwen3:8b` | 답 · 인텐트 보조 · 다시 쓰기에 쓰는 모델 |
| `LLM_EFFORT` | `low` | `low` · `medium` · `high` · `xhigh` · `max`. Opus 5.5 는 생각을 끌 수 없어 이 값으로 깊이를 정한다 |
| `LLM_TIMEOUT_MS` | `20000` · Ollama 면 `40000` | 모델 한 번을 기다리는 시간의 상한(연결 포함). 넘으면 「근거 없음」으로 간다(Ollama 는 조각 옮기기로 떨어진다). 실제로는 아래 한 턴 예산에서 남은 시간과 이 값 중 짧은 쪽 |
| `LLM_TURN_BUDGET_MS` | `25000` | 한 턴(고객의 입력 하나)에서 모델을 기다리는 시간의 합. 다시 쓰기 · 인텐트 보조는 한 번에 6초와 남은 예산의 1/4 중 짧은 쪽, 답 만들기는 남은 시간 전부. 다 쓰면 모델 실패와 같이 조각 옮기기로 떨어진다. 아래 「시간 제한의 순서」를 지켜야 한다 |
| `LLM_GROUND_CHECK` | Ollama 면 `on` · 그 밖 `off` | 모델 답의 근거 뒤 검사(`src/knowledge/ground.ts`): ① 인용한 조각이 질문의 근거인가(키 없는 모드와 같은 낱말 근거, 또는 뜻이 훨씬 가까움) ② 질문의 낱말이 찾은 다른 조각에만 있으면 다른 것을 답한 것 ③ 답의 규격 · 수치(숫자, 영문 1~3글자)가 인용한 조각에 글 그대로 있는가 ④ 답의 내용 낱말 50% 이상이 인용한 조각에 있는가. 걸리면 답하지 않고 까닭을 실행 기록에. Claude 는 자체 인용이 있어 기본으로 끈다 |
| `OLLAMA_KEEP_ALIVE` | (비움) | Ollama 가 모델을 메모리에 붙들어 둘 시간(`5m` · `30m` · `-1` 처럼). 비우면 Ollama 기본값. 메모리가 빠듯한 컴퓨터는 짧게, 첫 응답이 느린 게 싫으면 길게 |
| `LLM_INTENT_ASSIST` · `LLM_FOLLOWUP` | `on` | 인텐트 보조 · 이어지는 질문 다시 쓰기(Claude · Ollama 일 때만) |
| `INTENT_EMBED_MIN` | `0.8` | 예문 임베딩 인텐트의 확신 기준(코사인). 임베딩이 켜져 있을 때만 씀 |
| `TYPO_FIX` | `on` | 봇 낱말 자모 오타 맞춤(위 「말 알아듣기 단계」). `off` 면 끔 |
| `TYPO_MIN_LEN` · `TYPO_MAX_SHORT` · `TYPO_MAX_LONG` · `TYPO_LONG_FROM` | `2` · `1` · `2` · `4` | 오타로 볼 가장 짧은 글자 수 · 두 · 세 글자의 최대 자모 거리 · 긴 낱말의 최대 자모 거리 · 긴 낱말로 보는 글자 수 |
| `VOYAGE_API_KEY` | 빈 값 | 있으면 Voyage 로 임베딩한다. 없으면 임베딩 없이 낱말로만 찾는다 |
| `EMBEDDING_PROVIDER` | 키가 있으면 `voyage`, 없으면 `keyword` | `voyage`(바깥 API) · `ollama`(이 컴퓨터의 Ollama) · `keyword`(임베딩 없음). 예전 이름 `fake` 는 `keyword` 로 읽는다 |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | `ollama` 일 때의 주소. compose 에서는 `http://host.docker.internal:11434` |
| `TOOL_ALLOWED_HOSTS` | (없음) | 관리자가 등록한 API 도구가 부를 수 있는 호스트(쉼표로 여럿). 비어 있으면 아무 데도 부르지 않고 그 도구는 「시스템 오류」 출구로 간다. **리다이렉트한 곳도** 이 목록에 있어야 따라간다. 3초 · 1MB · JSON 만. 개발용 compose 는 `host.docker.internal` |
| `FETCH_PRIVATE_HOSTS` | (없음) | 사설 · 루프백 · 링크로컬 주소로 가도 되는 곳(쉼표로 여럿) — 도구 호출 · 이미지 대신 받기 · 웹 콘텐츠가 함께 본다. 「호스트」 면 그 호스트의 모든 포트, 「호스트:포트」 면 그 포트만. 이 목록에 없는 곳은 이름이 그런 주소로 풀리면 가져오지 않는다(`src/fetch/safe-fetch.ts`). 개발용 compose 는 `host.docker.internal:8411`(이 컴퓨터의 상품 목업 포트만). 운영에는 두지 않는다 |
| `MEDIA_RATE_LIMIT_PER_MINUTE` | `600` | 이미지 대신 받기를 고객 주소마다 1분에 몇 번까지 받을지. `0` 이면 끔 |
| `WEB_ALLOWED_HOSTS` | (없음) | 웹 콘텐츠가 주소로 가져올 수 있는 호스트(쉼표로 여럿). 비우면 공인 주소 어디든(관리자가 노드에 정한 주소) — 운영에서 좁히고 싶을 때만 넣는다. 사설 주소는 이것과 상관없이 `FETCH_PRIVATE_HOSTS` 의 곳만 |
| `EMBEDDING_MODEL` · `EMBEDDING_DIM` | 제공자의 기본(`voyage-4` · `bge-m3`) · `1024` | 모델을 바꾸면 조각을 새로 임베딩한다 |
| `KNOWLEDGE_MIN_SCORE` | 임베딩 모델의 기본값(Voyage 0.45 · bge-m3 0.50) | 근거가 약하다고 보는 기준(코사인 유사도, 0~1). 평가(`eval:retrieval`)로 맞춘다. 낱말로만 찾을 때는 쓰지 않고 낱말 근거 기준(0.3)으로 본다 |
| `LLM_DAILY_LIMIT` | `300` | 비용 상한 — 언어 모델(답 · 인텐트 보조 · 다시 쓰기)을 하루에 부를 수 있는 횟수. `0` 이면 제한 없음. 넘으면 모델을 부르지 않고 「잠시 쉬고 있어요」라고 안내한다(시나리오 · 간편 답변 · 상담사 연결은 그대로) |
| `LLM_SESSION_LIMIT` | `20` | 대화 하나에서 언어 모델을 부를 수 있는 횟수. `0` 이면 제한 없음. 센 값은 대화 상태에 저장된다 |
| `EMBEDDING_DAILY_LIMIT` | `3000` | 고객의 말을 하루에 임베딩할 수 있는 횟수. 넘으면 막지 않고 낱말 검색으로만 찾는다. `0` 이면 제한 없음 |
| `USAGE_TIMEZONE` | `Asia/Seoul` | 하루 집계를 가르는 시간대(집계는 `daily_usage` 테이블에 있어 재시작해도 이어진다) |
| `NOTIFY_WEBHOOK_URL` | (없음) | 대화 알림(`src/notify.ts`) — 새 대화 · 상담사 연결을 `{"text": "…"}` 로 POST 하는 주소(슬랙 Incoming Webhook 등). 봇 이름 · 시각 · 대화 번호 앞 6자리만 보내고 고객이 쓴 말 · 넘긴 값 · 주소는 보내지 않는다. 응답을 기다리게 하지 않으며 실패하면 기록에 경고 한 줄(주소는 적지 않음). 비우면 끔. `https://` · `http://` 만 |
| `NOTIFY_BOTS` · `NOTIFY_EVENTS` | (없음) · `start,handoff` | 알릴 봇 id(쉼표로 여럿, 비우면 전부) · 알릴 일(`start` 새 대화, `handoff` 상담사 연결 — 연결로 넘어간 순간에 한 번) |
| `NOTIFY_QUIET_MINUTES` · `NOTIFY_PER_HOUR` | `30` · `30` | 같은 고객 주소가 이 시간(분) 안에 같은 봇에서 다시 시작한 대화는 알리지 않는다(주소는 해시로 메모리에만) · 한 시간에 보낼 최대 수(넘은 수는 다음 시간의 첫 알림에 붙인다). `0` 이면 매번 · 제한 없음 |
| `DEMO_NOTICE` | 빈 값 | 챗봇 화면 위에 띄우는 안내(공개 데모용 — 공개는 보류(사용자 지시로 비공개 유지), 300자까지). 비우면 띄우지 않는다. `GET /v1/bots/{botId}` 의 `notice` 로 내려간다 |
| `CUSTOMER_TOKEN_SECRET` | 빈 값(끔) | 공개 채널의 고객 식별 토큰 키(32자 이상). 고객사 서버가 `base64url(JSON {bot, sub, exp})` 에 `HMAC-SHA256(키, "customer-token:" + 앞부분)` 을 `.` 으로 이어 만든 토큰을 `POST /v1/bots/{botId}/sessions` 의 `customerToken` 으로 보내면(챗봇 화면은 주소의 `#ct=`), 봇 · 만료(최대 하루) · 값 모양(영문 · 숫자 · `._@:+-` 100자)을 본 뒤 `sys_customer_id` 에 넣는다. 틀린 토큰은 막지 않고 없는 것으로 연다(`src/customer-token.ts`) |

숫자가 아닌 값을 넣으면 어느 값이 틀렸는지 말하고 뜨지 않습니다.

### 테이블

`bot_releases`(받은 릴리스) · `sessions`(대화) · `daily_usage`(하루 언어 모델 · 임베딩 호출 수 — 비용 상한) · `knowledge_vectors`(지식 조각의 임베딩 — 조각 hash · 모델마다 하나, float32 를 BLOB 으로). 이 MySQL(커뮤니티판)에는 `VECTOR` 형식은 있지만 거리 함수가 없어 유사도는 메모리에서 계산합니다. 봇 하나에 조각이 수천 개 정도면 충분하고, 그보다 커지면 전용 벡터 DB 로 바꿀 자리(`KnowledgeIndex`)를 두었습니다.

뜰 때 `src/store/mysql.ts` 의 스키마 단계 중 아직 하지 않은 것만 순서대로 실행하고 `schema_migrations` 에 적습니다(여러 대가 함께 떠도 이름 있는 잠금으로 한 대만 실행). 칸을 바꿀 때는 이미 나간 단계를 고치지 말고 맨 뒤에 새 단계를 붙입니다.

### 스냅샷 넣어 보기

함께 띄우면 설계 서비스가 릴리스를 보내 줍니다(공개 · 학습 · 스킨 저장 때, 그리고 뜰 때). 이 서비스만 따로 띄웠을 때는 예시 스냅샷을 직접 넣어 봅니다.

```bash
curl -X PUT http://localhost:8300/internal/bots/b1/releases/1 -H 'Content-Type: application/json' -H 'X-Internal-Secret: botstudio_local_internal_secret' --data-binary @test/fixtures/snapshot-b1.json
```

## 아직 없는 것

- 대화 이벤트 남기기(R5)
- 스트리밍 응답(지금은 답이 다 만들어진 뒤 한 번에 보낸다 — 챗봇 화면은 「답을 찾고 있어요」를 보여 준다)
- 재순위(reranker), PDF 문서
- 봇별 허용 도메인, 여러 대가 함께 세는 호출 제한(Redis 등)
- 요청 ID 로 설계 서비스 ↔ 실행 서비스 로그 잇기
