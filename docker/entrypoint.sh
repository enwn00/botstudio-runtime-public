#!/bin/sh
# node_modules 는 이름 있는 볼륨이라(호스트 macOS 와 분리) 비어 있거나 package-lock 이 바뀌면 다시 설치한다.
set -e
cd /app
if [ ! -f package.json ]; then
  echo "[runtime] 프로젝트가 없습니다. README 의 처음 설치 순서를 따르세요." >&2
  exec "$@"
fi
stamp=node_modules/.package-lock.stamp
if [ ! -d node_modules/fastify ] || [ ! -f "$stamp" ] || ! cmp -s package-lock.json "$stamp"; then
  npm ci --no-audit --no-fund
  cp package-lock.json "$stamp"
fi
exec "$@"
