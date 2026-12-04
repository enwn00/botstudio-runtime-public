#!/bin/sh
# 대화 평가를 시험용 실행 서비스에서 잰다 — 개발 스택(:8300)의 언어 모델 하루 예산 · 대화 기록을 쓰지 않는다.
#   1) 개발 스택 runtime DB 에서 평가 봇(b1)의 최신 릴리스 스냅샷을 읽기만 한다(처음 데이터 봇)
#   2) 이 폴더 코드로 시험용 runtime(bs-eval-runtime, :8391, 메모리 저장소, 호출 제한 · 예산 크게)을 띄워 그 스냅샷을 올린다
#   3) 그 안에서 npm run eval:chat 을 돌리고, 끝나면 컨테이너를 지운다
#   쓰는 법: scripts/eval-chat-test.sh [eval:chat 에 넘길 값...]   예: scripts/eval-chat-test.sh --all --out=/app/eval-chat-result.json
#   필요한 것: 개발 스택(botstudio-docker)이 떠 있을 것, 이 맥 Ollama 의 qwen3:8b · bge-m3,
#             이미지 botstudio-runtime:node26 · 볼륨 botstudio_runtime-node-modules(개발 스택을 한 번 띄우면 생김)
set -eu
cd "$(dirname "$0")/.."
DOCKER_DIR=${DOCKER_DIR:-../botstudio-docker} BOT=${EVAL_BOT:-b1}
NAME=bs-eval-runtime SECRET=eval_internal_secret_00000000
# TURN_LOG=<파일> 이면 끝날 때 시험용 runtime 의 턴 로그(JSON 한 줄씩 — 단계별 시간 stages · 모델 싣기 loads)를 그 파일에 남긴다
SNAP=$(mktemp); trap 'rm -f "$SNAP"; [ -n "${TURN_LOG:-}" ] && docker logs "$NAME" 2>/dev/null | grep "\"msg\":\"turn\"" > "$TURN_LOG"; docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT

(cd "$DOCKER_DIR" && docker compose exec -T runtime-db sh -c \
  "mysql --default-character-set=utf8mb4 -uruntime -p\"\$MYSQL_PASSWORD\" botstudio_runtime -N -B --raw -e \"SELECT snapshot FROM bot_releases WHERE bot_id='$BOT' ORDER BY release_no DESC LIMIT 1\"" 2>/dev/null) > "$SNAP"
[ -s "$SNAP" ] || { echo "개발 스택에서 봇 $BOT 의 릴리스를 읽지 못했어요" >&2; exit 1; }

docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -p 127.0.0.1:8391:3000 \
  -v "$PWD":/app -v botstudio_runtime-node-modules:/app/node_modules:ro -w /app \
  -e STORE=memory -e INTERNAL_SECRET="$SECRET" -e RATE_LIMIT_PER_MINUTE=1000000 \
  -e OLLAMA_URL=http://host.docker.internal:11434 -e LLM_PROVIDER=ollama -e EMBEDDING_PROVIDER=ollama -e LLM_EFFORT=low \
  -e LLM_DAILY_LIMIT=100000 -e LLM_SESSION_LIMIT=1000 -e EMBEDDING_DAILY_LIMIT=1000000 \
  botstudio-runtime:node26 node src/server.ts >/dev/null
for _ in $(seq 1 30); do curl -sf localhost:8391/health >/dev/null && break; sleep 1; done
RELEASE=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["release"])' "$SNAP")
curl -sf -X PUT "localhost:8391/internal/bots/$BOT/releases/$RELEASE" -H "x-internal-secret: $SECRET" -H 'content-type: application/json' --data-binary @"$SNAP" >/dev/null

echo "== 시험용 runtime · 봇 $BOT 릴리스 $RELEASE · $(date '+%Y-%m-%d %H:%M') · 부하 평균 $(uptime | sed -E "s/.*averages?: //")"
docker exec -e INTERNAL_SECRET="$SECRET" -e EVAL_BOT="$BOT" "$NAME" npm run -s eval:chat -- "$@"
