# botstudio-runtime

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
| POST | `/v1/sessions/{sessionId}/input` | 고객의 입력 한 번. 지금까지의 메시지 전체, 기다리는 것, 끝났는지 |
| GET | `/health` | 상태 |

입력(`type`): `text`(`text`) · `choice`(`label`) · `form`(`values`) · `form_exit` · `send_code`(`field`, `phone`) · `check_code`(`field`, `code`) · `pick`(`index`)

- 응답에는 그래프, 실행 기록, 지나간 노드, 상담사에게 넘긴 값이 들어가지 않습니다. 엔진이 시나리오를 만든 사람에게 하는 안내(출구가 비어 있다 등)는 고객용 문장으로 바꿔 보냅니다.
- 대화는 **시작할 때의 릴리스**로 끝까지 갑니다. 도중에 새로 공개돼도 하던 대화는 바뀌지 않습니다.
- 상태 코드: 없는 봇 · 대화 · 주소 404, 깨진 JSON · 빈 본문 400, 모양이 틀린 입력 422, 지금 받을 수 없는 입력(기다리는 폼이 없는데 폼을 냄) 409. 모두 `message` 에 사람이 읽을 문장이 있습니다.
- 입력 폼은 서버가 다시 검사합니다: 고르는 항목은 보기 안의 값만 받고, 휴대폰 인증은 인증번호를 받은 번호와 낸 번호가 같아야 통과합니다.
- 휴대폰 번호 · 사업자등록번호는 가린 값만 대화 상태와 응답에 남깁니다. 인증번호는 저장하지 않고, 인증번호를 보낸 번호는 열쇠로 만든 대조 값(HMAC)만 둡니다. 고객이 친 문장은 대화 내용이라 그대로 저장합니다.

### 내부 API — 설계 서비스만 부른다

`X-Internal-Secret` 헤더에 두 서비스가 나눠 가진 값(`INTERNAL_SECRET`)이 있어야 받습니다.

| 메서드 | 경로 | 내용 |
|---|---|---|
| PUT | `/internal/bots/{botId}/releases/{release}` | 공개 스냅샷 받기. 같은 릴리스를 다시 보내면 덮어씁니다 |
| GET | `/internal/bots/{botId}/release` | 지금 고객에게 나가는 릴리스 번호 |
| GET | `/internal/bots` | 가진 봇과 지금 릴리스 — 설계 서비스가 지운 봇을 찾아 내릴 때 본다 |
| DELETE | `/internal/bots/{botId}` | 봇 내리기 — 릴리스를 모두 지운다 |

번호가 가장 큰 릴리스가 「지금 것」입니다. 늦게 도착한 옛 릴리스는 받아 두지만(그 버전으로 하던 대화가 있을 수 있어서) 지금 것을 바꾸지 않습니다.

## 구조

```
src/server.ts        시작점 — 환경 값, 저장소 열기, 서버 띄우기
src/app.ts           HTTP 경로와 입력 읽기
src/conversation.ts  입력 하나를 엔진에 넘기고, 고객 화면이 그릴 모양으로 바꾸기
src/snapshot.ts      공개 스냅샷의 모양 검사, 엔진용 봇으로 바꾸기
src/store/           저장소 — store(모양) · memory(테스트) · mysql
src/engine/          대화 엔진과 추론 — 화면에 있던 것을 그대로 옮긴 것(아래 참고)
test/                대화 대조 테스트 · HTTP 계약 테스트 · 저장소 테스트 · 설계 서비스가 만든 스냅샷으로 하는 계약 테스트
docker/              개발용 이미지 · entrypoint
```

### 엔진에 대해

`src/engine/` 은 화면(브라우저)에 있던 엔진 · 추론 코드를 가져온 것입니다. 챗봇 페이지에 있던 사본은 지웠고, 관리자 페이지(`botstudio-admin/src/lib`)에는 테스트 탭 때문에 아직 같은 사본이 있습니다. 바꾼 것은 둘뿐입니다: 가져오기 경로에 확장자를 붙였고, 화면의 `store` 대신 요청마다 봇을 걸어 두는 `context.ts` 를 씁니다.
동작을 바꾸지 않고 옮기려고 그렇게 했습니다. 관리자 쪽 사본까지 지우고 나면(설계 문서의 R4) 여기가 엔진의 유일한 자리가 되고, 화면 검사용 코드처럼 실행에 쓰지 않는 부분을 그때 덜어냅니다.

도구 호출 결과와 문서 검색은 아직 `src/engine/catalog.ts` 에 넣어 둔 값으로 동작합니다(실제 연동 전).

## 명령

```bash
docker compose exec runtime npm test          # 테스트 (MySQL 저장소 테스트 포함)
docker compose exec runtime npm run typecheck
docker compose exec runtime npm run lint
```

MySQL 저장소 테스트는 개발 DB 를 그대로 씁니다. 시험용 봇(`t` 로 시작)의 릴리스는 테스트가 끝나며 지우고, 시험용 대화 세션 한 줄만 남습니다.

### 스냅샷 넣어 보기

함께 띄우면 설계 서비스가 릴리스를 보내 줍니다(공개 · 학습 · 스킨 저장 때, 그리고 뜰 때). 이 서비스만 따로 띄웠을 때는 예시 스냅샷을 직접 넣어 봅니다.

```bash
curl -X PUT http://localhost:8300/internal/bots/b1/releases/1 -H 'Content-Type: application/json' -H 'X-Internal-Secret: botstudio_local_internal_secret' --data-binary @test/fixtures/snapshot-b1.json
```

## 아직 없는 것

- 관리자 테스트 탭의 미리보기 세션(R4), 대화 이벤트 남기기(R5)
- 호출 제한, 봇별 허용 도메인
- 오래된 세션 지우기
