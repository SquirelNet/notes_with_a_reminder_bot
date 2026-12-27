import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { openDatabase } from '../src/db/connection.ts';

function objectNames(db: ReturnType<typeof openDatabase>, type: 'table' | 'index'): string[] {
  const rows = db
    .prepare('SELECT name FROM sqlite_master WHERE type = ? ORDER BY name')
    .all(type) as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

describe('openDatabase', () => {
  it('создаёт таблицы ideas и allowed_users и индекс по владельцу и дате', () => {
    const db = openDatabase(':memory:');
    try {
      const tables = objectNames(db, 'table');
      assert.ok(tables.includes('ideas'), 'нет таблицы ideas');
      assert.ok(tables.includes('allowed_users'), 'нет таблицы allowed_users');

      const indexes = objectNames(db, 'index');
      assert.ok(indexes.includes('idx_ideas_owner_created'), 'нет индекса idx_ideas_owner_created');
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
