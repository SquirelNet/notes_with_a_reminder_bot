import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { AccessRepository } from '../src/db/access.ts';
import { openDatabase } from '../src/db/connection.ts';

describe('AccessRepository', () => {
  it('считает пользователем только записанного в базу', () => {
    const db = openDatabase(':memory:');
    try {
      const repo = new AccessRepository(db);
      assert.equal(repo.isUser(100), false);

      repo.addUser(100);
      repo.addUser(100);

      assert.equal(repo.isUser(100), true);
      assert.equal(repo.isUser(200), false);
      assert.equal(repo.getMainAdmin(), null);
    } finally {
      db.close();
    }
  });

  it('записывает главного администратора один раз при повторном запуске', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idea-bot-access-'));
    const dbPath = join(dir, 'ideas.db');
    try {
      const first = openDatabase(dbPath);
      new AccessRepository(first).setMainAdmin(555);
      first.close();

      const second = openDatabase(dbPath);
      try {
        const repo = new AccessRepository(second);
        repo.setMainAdmin(555);

        assert.equal(repo.getMainAdmin(), 555);
        assert.equal(repo.isUser(555), true);
        assert.equal(second.prepare('SELECT COUNT(*) AS count FROM allowed_users').get()?.count, 1);
      } finally {
        second.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('при смене главного оставляет прежнего пользователем', () => {
    const db = openDatabase(':memory:');
    try {
      const repo = new AccessRepository(db);
      repo.setMainAdmin(1);

      repo.setMainAdmin(2);

      assert.equal(repo.getMainAdmin(), 2);
      assert.equal(repo.isUser(1), true);
    } finally {
      db.close();
    }
  });

  it('отмечает главным уже записанного пользователя', () => {
    const db = openDatabase(':memory:');
    try {
      const repo = new AccessRepository(db);
      repo.addUser(7);

      repo.setMainAdmin(7);

      assert.equal(repo.getMainAdmin(), 7);
    } finally {
      db.close();
    }
  });

  it('не допускает двух главных администраторов на уровне схемы', () => {
    const db = openDatabase(':memory:');
    try {
      new AccessRepository(db).setMainAdmin(1);

      assert.throws(
        () =>
          db.exec(
            `INSERT INTO allowed_users (telegram_id, added_at, is_main_admin) VALUES (2, 'x', 1)`,
          ),
        /UNIQUE constraint failed/,
      );
    } finally {
      db.close();
    }
  });
});
