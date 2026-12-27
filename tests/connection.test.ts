import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { DatabaseSync } from 'node:sqlite';

import { openDatabase } from '../src/db/connection.ts';

function objectNames(db: ReturnType<typeof openDatabase>, type: 'table' | 'index'): string[] {
  const rows = db
    .prepare('SELECT name FROM sqlite_master WHERE type = ? ORDER BY name')
    .all(type) as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

describe('openDatabase', () => {
  it('создаёт таблицы ideas, allowed_users, reminders и индексы', () => {
    const db = openDatabase(':memory:');
    try {
      const tables = objectNames(db, 'table');
      assert.ok(tables.includes('ideas'), 'нет таблицы ideas');
      assert.ok(tables.includes('allowed_users'), 'нет таблицы allowed_users');
      assert.ok(tables.includes('reminders'), 'нет таблицы reminders');

      const indexes = objectNames(db, 'index');
      assert.ok(indexes.includes('idx_ideas_owner_created'), 'нет индекса idx_ideas_owner_created');
      assert.ok(indexes.includes('idx_reminders_remind_at'), 'нет индекса idx_reminders_remind_at');

      const reminderColumns = (
        db.prepare('PRAGMA table_info(reminders)').all() as Array<{ name: string; notnull: number }>
      ).map((column) => column.name);
      assert.deepEqual(reminderColumns, ['id', 'idea_id', 'owner_id', 'remind_at', 'created_at']);
    } finally {
      db.close();
    }
  });

  it('добавляет таблицу reminders при открытии существующей БД без неё, сохраняя идеи', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idea-bot-upgrade-'));
    const dbPath = join(dir, 'ideas.db');
    try {
      const old = new DatabaseSync(dbPath);
      old.exec(`
        CREATE TABLE ideas (
          id          INTEGER PRIMARY KEY AUTOINCREMENT,
          owner_id    INTEGER NOT NULL,
          title       TEXT    NOT NULL,
          description TEXT    NOT NULL DEFAULT '',
          status      TEXT    NOT NULL DEFAULT 'new'
                      CHECK (status IN ('new','in_progress','done','deferred','dropped')),
          created_at  TEXT    NOT NULL,
          updated_at  TEXT    NOT NULL
        );
        CREATE TABLE allowed_users (
          telegram_id INTEGER PRIMARY KEY,
          added_at    TEXT NOT NULL
        );
        INSERT INTO ideas (owner_id, title, description, status, created_at, updated_at)
        VALUES (7, 'Старая идея', 'Описание', 'in_progress', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      `);
      old.close();

      const db = openDatabase(dbPath);
      try {
        const tables = objectNames(db, 'table');
        assert.ok(tables.includes('reminders'), 'нет таблицы reminders после обновления');
        assert.ok(objectNames(db, 'index').includes('idx_reminders_remind_at'));

        const idea = db
          .prepare('SELECT owner_id, title, status FROM ideas WHERE id = 1')
          .get() as { owner_id: number; title: string; status: string };
        assert.equal(Number(idea.owner_id), 7);
        assert.equal(idea.title, 'Старая идея');
        assert.equal(idea.status, 'in_progress');

        db.prepare(
          `INSERT INTO reminders (idea_id, owner_id, remind_at, created_at)
           VALUES (1, 7, '2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
        ).run();
        const count = db.prepare('SELECT COUNT(*) AS count FROM reminders').get() as { count: number };
        assert.equal(Number(count.count), 1);
      } finally {
        db.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('запрещает два напоминания на одну идею и удаляет напоминание вместе с идеей', () => {
    const db = openDatabase(':memory:');
    try {
      db.prepare(
        `INSERT INTO ideas (owner_id, title, description, status, created_at, updated_at)
         VALUES (1, 'Идея', '', 'new', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      ).run();
      const insert = db.prepare(
        `INSERT INTO reminders (idea_id, owner_id, remind_at, created_at)
         VALUES (1, 1, '2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      );
      insert.run();
      assert.throws(() => insert.run(), /UNIQUE constraint failed/);

      db.prepare('DELETE FROM ideas WHERE id = 1').run();
      const count = db.prepare('SELECT COUNT(*) AS count FROM reminders').get() as { count: number };
      assert.equal(Number(count.count), 0);
    } finally {
      db.close();
    }
  });

  it('отклоняет неизвестный статус идеи на уровне схемы', () => {
    const db = openDatabase(':memory:');
    try {
      assert.throws(() => {
        db.prepare(
          `INSERT INTO ideas (owner_id, title, description, status, created_at, updated_at)
           VALUES (1, 'Идея', '', 'unknown', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
        ).run();
      }, /CHECK constraint failed/);
    } finally {
      db.close();
    }
  });

  it('создаёт файл БД вместе с недостающими каталогами и переоткрывается без потери данных', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idea-bot-db-'));
    const dbPath = join(dir, 'nested', 'ideas.db');
    try {
      const first = openDatabase(dbPath);
      first
        .prepare(
          `INSERT INTO ideas (owner_id, title, description, status, created_at, updated_at)
           VALUES (1, 'Идея', '', 'new', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
        )
        .run();
      first.close();

      assert.equal(existsSync(dbPath), true);

      const second = openDatabase(dbPath);
      try {
        const row = second.prepare('SELECT COUNT(*) AS count FROM ideas').get() as { count: number };
        assert.equal(Number(row.count), 1);
      } finally {
        second.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
