#!/usr/bin/env bash
set -euo pipefail

# Обновление бота на сервере: бэкап → свежий код → сборка → перезапуск.
# Старый контейнер работает, пока собирается новый образ; простой — секунды.
#
# Использование: deploy/deploy.sh
# Переменные окружения: APP_DIR, BRANCH (по умолчанию main).

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
BRANCH="${BRANCH:-main}"
COMPOSE=(docker compose --project-directory "$APP_DIR" -f "$APP_DIR/docker-compose.yml")

cd "$APP_DIR"

if [ ! -f .env ]; then
  echo "Нет файла $APP_DIR/.env — создайте его по инструкции из DEPLOY.md." >&2
  exit 1
fi

# 1. Бэкап перед обновлением (если контейнер уже запущен).
if "${COMPOSE[@]}" ps --status running --services 2>/dev/null | grep -qx bot; then
  "$APP_DIR/deploy/backup.sh"
else
  echo "Контейнер ещё не запущен — пропускаю бэкап."
fi

# 2. Свежий код без merge-коммитов.
git pull --ff-only origin "$BRANCH"

# 3. Сборка нового образа, пока старый контейнер продолжает работать.
"${COMPOSE[@]}" build --pull bot

# 4. Перезапуск контейнера; миграции БД применятся при старте.
"${COMPOSE[@]}" up -d --remove-orphans

# 5. Итоговый статус.
"${COMPOSE[@]}" ps
echo "Готово. Логи: docker compose logs -f --tail=50 bot"
