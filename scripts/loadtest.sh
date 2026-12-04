#!/bin/sh
# k6 부하 시험 — 개발 스택(:8300)과 운영 스택은 건드리지 않고, 이 폴더 코드로 시험용 실행 서비스를 따로 띄워 잰다.
#   저장소: 메모리(STORE=memory) · 봇: test/fixtures/snapshot-from-design-service.json(b1) · 호출 제한: 사실상 끔
#   쓰는 법: scripts/loadtest.sh <묶음> [k6 에 넘길 -e 값...]
#     scenario    시나리오 턴(언어 모델 · 임베딩 없음)          기본 20명 30초
#     search      지식 질문, 낱말 검색 + 조각 옮기기(모델 없음)   기본 20명 30초
#     search-bge  지식 질문, bge-m3 임베딩 검색(Ollama) + 조각 옮기기  기본 2명 30초
#     llm         지식 질문, bge-m3 + qwen3:8b 답 만들기(Ollama)   기본 1명 8번
#   예: scripts/loadtest.sh scenario -e VUS=50 -e DURATION=1m
#   필요한 것: Docker, 이미지 botstudio-runtime:node26 · 볼륨 botstudio_runtime-node-modules(개발 스택을 한 번 띄우면 생김),
#             search-bge · llm 은 이 컴퓨터의 Ollama(bge-m3, qwen3:8b)
set -eu
cd "$(dirname "$0")/.."
PROFILE=${1:?"묶음을 골라 주세요: scenario | search | search-bge | llm"}; shift
NAME=bs-load-runtime NET=botstudio-loadtest SECRET=loadtest_internal_secret_0000 K6_IMAGE=grafana/k6:1.0.0

case "$PROFILE" in
  scenario)   SCRIPT=scenario.js;  ENV="-e LLM_PROVIDER=extractive -e EMBEDDING_PROVIDER=keyword"; K6="" ;;
  search)     SCRIPT=knowledge.js; ENV="-e LLM_PROVIDER=extractive -e EMBEDDING_PROVIDER=keyword"; K6="" ;;
  search-bge) SCRIPT=knowledge.js; ENV="-e LLM_PROVIDER=extractive -e EMBEDDING_PROVIDER=ollama"; K6="-e VUS=2" ;;
  llm)        SCRIPT=knowledge.js; ENV="-e LLM_PROVIDER=ollama -e EMBEDDING_PROVIDER=ollama"; K6="-e VUS=1 -e ITERATIONS=8" ;;
  *) echo "모르는 묶음: $PROFILE" >&2; exit 2 ;;
esac

docker network create "$NET" >/dev/null 2>&1 || true
docker rm -f "$NAME" >/dev/null 2>&1 || true
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT
# shellcheck disable=SC2086
docker run -d --name "$NAME" --network "$NET" -p 127.0.0.1:8390:3000 \
  -v "$PWD":/app -v botstudio_runtime-node-modules:/app/node_modules:ro -w /app \
  -e STORE=memory -e INTERNAL_SECRET="$SECRET" -e RATE_LIMIT_PER_MINUTE=1000000 \
  -e OLLAMA_URL=http://host.docker.internal:11434 -e LLM_DAILY_LIMIT=100000 -e LLM_SESSION_LIMIT=1000 -e EMBEDDING_DAILY_LIMIT=1000000 \
  $ENV botstudio-runtime:node26 node src/server.ts >/dev/null

for _ in $(seq 1 30); do curl -sf localhost:8390/health >/dev/null && break; sleep 1; done
# 봇 b1 을 올린다(설계 서비스가 보내는 것과 같은 스냅샷). 임베딩 묶음은 이때 문서 조각을 임베딩한다
curl -sf -X PUT localhost:8390/internal/bots/b1/releases/5 -H "x-internal-secret: $SECRET" -H 'content-type: application/json' \
  --data-binary @test/fixtures/snapshot-from-design-service.json >/dev/null

echo "== 묶음 $PROFILE · $(date '+%Y-%m-%d %H:%M') · $(uname -m) · CPU $(sysctl -n hw.ncpu 2>/dev/null || nproc)개 · 부하 평균 $(uptime | sed -E "s/.*averages?: //")"
# shellcheck disable=SC2086
docker run --rm --network "$NET" -v "$PWD/loadtest":/loadtest -v "$PWD/test/fixtures":/test/fixtures:ro -w /loadtest \
  -e BASE_URL="http://$NAME:3000" $K6 "$@" "$K6_IMAGE" run --quiet $SCRIPT 2>&1 \
  | grep -vE '^time=.*level=(info|debug)' || true

# 서버 쪽 지표(2-2 의 /internal/metrics 가 있는 코드면) — k6 가 잰 값(네트워크 포함)과 견준다
curl -sf localhost:8390/internal/metrics -H "x-internal-secret: $SECRET" && echo || true
