import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { DatabaseSync } from 'node:sqlite';

import {
  MIGRATIONS,
  applyMigrations,
  openDatabase,
  type Migration,
} from '../src/db/connection.ts';

/** Последняя версия схемы, которую понимает код. */
const LATEST = MIGRATIONS.length;

function objectNames(db: ReturnType<typeof openDatabase>, type: 'table' | 'index'): string[] {
  const rows = db
    .prepare('SELECT name FROM sqlite_master WHERE type = ? ORDER BY name')
    .all(type) as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

function schemaVersion(db: ReturnType<typeof openDatabase>): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  return Number(row.user_version);
}

function insertIdea(db: ReturnType<typeof openDatabase>, title = 'Идея'): void {
  db.prepare(
    `INSERT INTO ideas (owner_id, title, description, status, created_at, updated_at)
     VALUES (1, ?, '', 'new', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
  ).run(title);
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
      assert.equal(schemaVersion(db), LATEST);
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
        assert.equal(schemaVersion(db), LATEST);
      } finally {
        db.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('применяет миграции к существующей БД без номера версии и сохраняет данные', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idea-bot-legacy-db-'));
    const dbPath = join(dir, 'ideas.db');
    try {
      // Старая версия бота создавала таблицы, но не выставляла PRAGMA user_version.
      const legacy = new DatabaseSync(dbPath);
      legacy.exec('PRAGMA foreign_keys = ON;');
      const baseline = MIGRATIONS[0];
      assert.ok(baseline);
      baseline.up(legacy);
      assert.equal(schemaVersion(legacy), 0);
      insertIdea(legacy, 'Идея до миграции');
      legacy
        .prepare(
          `INSERT INTO reminders (idea_id, owner_id, remind_at, created_at)
           VALUES (1, 1, '2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
        )
        .run();
      legacy.close();

      const db = openDatabase(dbPath);
      try {
        assert.equal(schemaVersion(db), LATEST);
        const idea = db.prepare('SELECT title FROM ideas WHERE id = 1').get() as { title: string };
        assert.equal(idea.title, 'Идея до миграции');
        const reminder = db.prepare('SELECT COUNT(*) AS count FROM reminders').get() as { count: number };
        assert.equal(Number(reminder.count), 1);
        assert.equal(applyMigrations(db), LATEST);
        assert.equal(schemaVersion(db), LATEST);
      } finally {
        db.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('обновляет базу версии 1, сохраняя пользователей, идеи и напоминания', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idea-bot-v1-db-'));
    const dbPath = join(dir, 'ideas.db');
    try {
      const old = new DatabaseSync(dbPath);
      applyMigrations(old, MIGRATIONS.slice(0, 1));
      old.exec(`INSERT INTO allowed_users (telegram_id, added_at) VALUES (7, '2026-01-01T00:00:00.000Z')`);
      insertIdea(old, 'Старая идея');
      old.exec(`INSERT INTO reminders (idea_id, owner_id, remind_at, created_at)
                VALUES (1, 1, '2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`);
      old.close();

      const db = openDatabase(dbPath);
      try {
        assert.equal(schemaVersion(db), LATEST);
        const user = db.prepare('SELECT telegram_id, is_main_admin FROM allowed_users').get();
        assert.deepEqual({ ...user }, { telegram_id: 7, is_main_admin: 0 });
        assert.equal(db.prepare('SELECT title FROM ideas').get()?.title, 'Старая идея');
        assert.equal(db.prepare('SELECT COUNT(*) AS count FROM reminders').get()?.count, 1);
        assert.ok(objectNames(db, 'index').includes('idx_allowed_users_main_admin'));
      } finally {
        db.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('обновляет базу версии 2, сохраняя главного администратора', () => {
    const db = new DatabaseSync(':memory:');
    try {
      applyMigrations(db, MIGRATIONS.slice(0, 2));
      db.exec(`INSERT INTO allowed_users (telegram_id, added_at, is_main_admin)
               VALUES (7, '2026-01-01T00:00:00.000Z', 1)`);

      applyMigrations(db);

      const user = db
        .prepare('SELECT telegram_id, is_main_admin, name, username FROM allowed_users')
        .get();
      assert.deepEqual({ ...user }, { telegram_id: 7, is_main_admin: 1, name: '', username: null });
    } finally {
      db.close();
    }
  });

  it('обновляет базу версии 3: прежние пользователи получают полный доступ', () => {
    const db = new DatabaseSync(':memory:');
    try {
      applyMigrations(db, MIGRATIONS.slice(0, 3));
      db.exec(`INSERT INTO allowed_users (telegram_id, added_at, name)
               VALUES (7, '2026-01-01T00:00:00.000Z', 'Имя')`);

      applyMigrations(db);

      const user = db.prepare('SELECT name, access, access_changed_at FROM allowed_users').get();
      assert.deepEqual({ ...user }, { name: 'Имя', access: 'full', access_changed_at: null });
    } finally {
      db.close();
    }
  });

  it('обновляет базу версии 4: прежние пользователи не становятся администраторами', () => {
    const db = new DatabaseSync(':memory:');
    try {
      applyMigrations(db, MIGRATIONS.slice(0, 4));
      db.exec(`INSERT INTO allowed_users (telegram_id, added_at, access)
               VALUES (7, '2026-01-01T00:00:00.000Z', 'restricted')`);

      applyMigrations(db);

      const user = db.prepare('SELECT access, is_admin FROM allowed_users').get();
      assert.deepEqual({ ...user }, { access: 'restricted', is_admin: 0 });
    } finally {
      db.close();
    }
  });

  it('не допускает двух запросов без решения от одного человека на уровне схемы', () => {
    const db = openDatabase(':memory:');
    try {
      const insert = db.prepare(
        `INSERT INTO access_requests (telegram_id, name, created_at) VALUES (7, 'Имя', 'x')`,
      );
      insert.run();
      assert.throws(() => insert.run(), /UNIQUE constraint failed/);
      db.exec(`UPDATE access_requests SET status = 'rejected'`);
      insert.run();
    } finally {
      db.close();
    }
  });

  it('выполняет следующую миграцию в транзакции и сохраняет данные', () => {
    const db = openDatabase(':memory:');
    try {
      insertIdea(db);
      db.prepare(
        `INSERT INTO reminders (idea_id, owner_id, remind_at, created_at)
         VALUES (1, 1, '2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      ).run();

      const addPriority: Migration = {
        version: LATEST + 1,
        up(database) {
          database.exec(`ALTER TABLE ideas ADD COLUMN priority INTEGER NOT NULL DEFAULT 0`);
        },
      };

      assert.equal(applyMigrations(db, [...MIGRATIONS, addPriority]), LATEST + 1);
      assert.equal(schemaVersion(db), LATEST + 1);

      const columns = (
        db.prepare('PRAGMA table_info(ideas)').all() as Array<{ name: string }>
      ).map((column) => column.name);
      assert.ok(columns.includes('priority'));
      const idea = db.prepare('SELECT title, priority FROM ideas WHERE id = 1').get() as {
        title: string;
        priority: number;
      };
      assert.equal(idea.title, 'Идея');
      assert.equal(Number(idea.priority), 0);
      const reminder = db.prepare('SELECT COUNT(*) AS count FROM reminders').get() as { count: number };
      assert.equal(Number(reminder.count), 1);
    } finally {
      db.close();
    }
  });

  it('откатывает упавшую миграцию, оставляя версию и данные прежними', () => {
    const db = openDatabase(':memory:');
    try {
      insertIdea(db, 'Важная идея');

      const failing: Migration = {
        version: LATEST + 1,
        up(database) {
          database.exec('ALTER TABLE ideas ADD COLUMN broken TEXT');
          throw new Error('миграция не удалась');
        },
      };

      assert.throws(
        () => applyMigrations(db, [...MIGRATIONS, failing]),
        /миграция не удалась/,
      );
      assert.equal(schemaVersion(db), LATEST);
      const columns = (
        db.prepare('PRAGMA table_info(ideas)').all() as Array<{ name: string }>
      ).map((column) => column.name);
      assert.ok(!columns.includes('broken'));
      const row = db.prepare('SELECT title FROM ideas WHERE id = 1').get() as { title: string };
      assert.equal(row.title, 'Важная идея');
    } finally {
      db.close();
    }
  });

  it('отказывается работать с БД, версия схемы которой новее кода', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idea-bot-future-db-'));
    const dbPath = join(dir, 'ideas.db');
    try {
      const future = new DatabaseSync(dbPath);
      future.exec(`PRAGMA user_version = ${LATEST + 1};`);
      future.close();

      assert.throws(() => openDatabase(dbPath), /новее, чем понимает код/);

      const check = new DatabaseSync(dbPath);
      try {
        assert.equal(
          Number((check.prepare('PRAGMA user_version').get() as { user_version: number }).user_version),
          LATEST + 1,
        );
      } finally {
        check.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('отклоняет непоследовательные версии миграций до изменения БД', () => {
    const db = openDatabase(':memory:');
    try {
      assert.throws(
        () => applyMigrations(db, [{ version: 2, up() {} }]),
        /последовательные версии/,
      );
      assert.equal(schemaVersion(db), LATEST);
    } finally {
      db.close();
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
