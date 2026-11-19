# 대화 실행 서비스 개발 서버 — Node.js 26 (TypeScript 를 그대로 실행한다)
FROM node:26.13.1-bookworm-slim

WORKDIR /app
COPY entrypoint.sh /usr/local/bin/app-entrypoint
RUN chmod +x /usr/local/bin/app-entrypoint

EXPOSE 3000
ENTRYPOINT ["app-entrypoint"]
CMD ["npm", "run", "dev"]
