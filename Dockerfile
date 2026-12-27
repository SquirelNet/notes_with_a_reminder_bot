FROM node:24-bookworm-slim

ENV DB_PATH=/app/data/ideas.db

# tzdata нужен, чтобы переменная TZ (например, Europe/Moscow) корректно влияла на время в карточках.
RUN apt-get update \
  && apt-get install -y --no-install-recommends tzdata \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# npm ci выполняется до NODE_ENV=production, потому что для запуска нужен tsx из devDependencies.
COPY package.json package-lock.json ./
RUN npm ci && npm cache clean --force

COPY --chown=node:node tsconfig.json ./
COPY --chown=node:node src ./src

RUN mkdir -p /app/data && chown -R node:node /app

ENV NODE_ENV=production
USER node

VOLUME ["/app/data"]

# node напрямую (PID 1), чтобы SIGTERM доходил до бота и он корректно завершался.
CMD ["node", "--import", "tsx", "src/index.ts"]
