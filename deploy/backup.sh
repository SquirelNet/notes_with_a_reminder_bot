#!/usr/bin/env bash
set -euo pipefail

# Онлайн-бэкап SQLite-базы бота без остановки контейнера.
# Внутри контейнера выполняется `VACUUM INTO` (консистентный снимок),
# готовый файл через stdout сохраняется на хост. Бэкапы старше KEEP_DAYS удаляются.
#
# Использование: deploy/backup.sh
# Переменные окружения: BACKUP_DIR, KEEP_DAYS (по умолчанию 14), DB_FILE (путь внутри контейнера).

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
BACKUP_DIR="${BACKUP_DIR:-/var/lib/idea-bot/backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
DB_FILE="${DB_FILE:-/app/data/ideas.db}"
COMPOSE=(docker compose --project-directory "$APP_DIR" -f "$APP_DIR/docker-compose.yml")

if ! "${COMPOSE[@]}" ps --status running --services 2>/dev/null | grep -qx bot; then
  echo "Контейнер bot не запущен — онлайн-бэкап невозможен." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
host_backup="$BACKUP_DIR/ideas-$timestamp.db"
tmp_backup="$host_backup.tmp"
container_tmp="/tmp/idea-bot-backup-$timestamp-$$.db"

set +e
"${COMPOSE[@]}" exec -T \
  -e BACKUP_FILE="$container_tmp" \
  -e DB_FILE="$DB_FILE" \
  bot node --input-type=module >"$tmp_backup" <<'NODE'
import { readFileSync, unlinkSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync(process.env.DB_FILE);
const target = process.env.BACKUP_FILE;
try {
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
} finally {
  db.close();
}

try {
  process.stdout.write(readFileSync(target));
} finally {
  unlinkSync(target);
}
NODE
status=$?
set -e

if [ "$status" -ne 0 ]; then
  rm -f "$tmp_backup"
  echo "Ошибка создания бэкапа (код $status)." >&2
  exit "$status"
fi

if [ "$(head -c 15 "$tmp_backup")" != "SQLite format 3" ]; then
  echo "Ошибка: полученный файл не является базой SQLite." >&2
  rm -f "$tmp_backup"
  exit 1
fi

mv "$tmp_backup" "$host_backup"
echo "Бэкап создан: $host_backup ($(du -h "$host_backup" | cut -f1))"

find "$BACKUP_DIR" -maxdepth 1 -type f -name 'ideas-*.db' -mtime +"$KEEP_DAYS" -delete
