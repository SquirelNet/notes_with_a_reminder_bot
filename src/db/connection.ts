import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

export interface Migration {
  version: number;
  up(db: DatabaseSync): void;
}

const BASELINE_SCHEMA = `
CREATE TABLE IF NOT EXISTS ideas (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id    INTEGER NOT NULL,
  title       TEXT    NOT NULL,
  description TEXT    NOT NULL DEFAULT '',
  status      TEXT    NOT NULL DEFAULT 'new'
              CHECK (status IN ('new','in_progress','done','deferred','dropped')),
  created_at  TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ideas_owner_created ON ideas(owner_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS allowed_users (
  telegram_id INTEGER PRIMARY KEY,
  added_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reminders (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  idea_id    INTEGER NOT NULL UNIQUE REFERENCES ideas(id) ON DELETE CASCADE,
  owner_id   INTEGER NOT NULL,
  remind_at  TEXT    NOT NULL,
  created_at TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reminders_remind_at ON reminders(remind_at);
`;

/**
 * Упорядоченный список миграций схемы. Версии идут подряд с 1.
 * Уже выпущенные миграции не редактируются — изменения схемы добавляются новой версией.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    up(db) {
      db.exec(BASELINE_SCHEMA);
    },
  },
  {
    version: 2,
    up(db) {
      // Частичный уникальный индекс: главный администратор может быть только один.
      db.exec(`
        ALTER TABLE allowed_users ADD COLUMN is_main_admin INTEGER NOT NULL DEFAULT 0;
        CREATE UNIQUE INDEX idx_allowed_users_main_admin
          ON allowed_users(is_main_admin) WHERE is_main_admin = 1;
      `);
    },
  },
  {
    version: 3,
    up(db) {
      // Частичный уникальный индекс: у человека не больше одного запроса без решения.
      db.exec(`
        ALTER TABLE allowed_users ADD COLUMN name TEXT NOT NULL DEFAULT '';
        ALTER TABLE allowed_users ADD COLUMN username TEXT;
        CREATE TABLE access_requests (
          id          INTEGER PRIMARY KEY AUTOINCREMENT,
          telegram_id INTEGER NOT NULL,
          name        TEXT    NOT NULL,
          username    TEXT,
          status      TEXT    NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending','approved','rejected')),
          created_at  TEXT    NOT NULL,
          decided_at  TEXT,
          decided_by  INTEGER
        );
        CREATE UNIQUE INDEX idx_access_requests_pending
          ON access_requests(telegram_id) WHERE status = 'pending';
      `);
    },
  },
  {
    version: 4,
    up(db) {
      db.exec(`
        ALTER TABLE allowed_users ADD COLUMN access TEXT NOT NULL DEFAULT 'full'
          CHECK (access IN ('full','restricted','blocked'));
        ALTER TABLE allowed_users ADD COLUMN access_changed_at TEXT;
      `);
    },
  },
  {
    version: 5,
    up(db) {
      // Назначенные администраторы; главный отмечен отдельно в is_main_admin.
      db.exec('ALTER TABLE allowed_users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;');
    },
  },
];

function getUserVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version?: number | bigint } | undefined;
  const version = Number(row?.user_version ?? 0);
  if (!Number.isInteger(version) || version < 0) {
    throw new Error(`Некорректная версия схемы БД: ${String(row?.user_version)}`);
  }
  return version;
}

/**
 * Применяет ещё не выполненные миграции по порядку, каждую в отдельной транзакции,
 * и возвращает итоговую версию схемы (`PRAGMA user_version`).
 */
export function applyMigrations(
  db: DatabaseSync,
  migrations: readonly Migration[] = MIGRATIONS,
): number {
  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  for (let index = 0; index < sorted.length; index += 1) {
    if (sorted[index].version !== index + 1) {
      throw new Error('Миграции должны иметь последовательные версии 1, 2, 3, …');
    }
  }

  const latest = sorted.at(-1)?.version ?? 0;
  let current = getUserVersion(db);
  if (current > latest) {
    throw new Error(
      `Версия БД (${current}) новее, чем понимает код бота (${latest}). Обновите код бота.`,
    );
  }

  for (const migration of sorted) {
    if (migration.version <= current) continue;

    db.exec('BEGIN IMMEDIATE');
    try {
      migration.up(db);
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Если SQLite уже откатил транзакцию, пробрасываем исходную ошибку.
      }
      throw error;
    }
    current = migration.version;
  }

  return current;
}

/**
 * Открывает SQLite-базу (файл или `:memory:`) и доводит её схему до актуальной версии.
 */
export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    const dir = dirname(dbPath);
    if (dir !== '' && dir !== '.') {
      mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec('PRAGMA busy_timeout = 5000;');
    applyMigrations(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
