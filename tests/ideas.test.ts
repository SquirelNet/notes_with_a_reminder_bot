import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { openDatabase } from '../src/db/connection.ts';
import { IdeaRepository } from '../src/db/ideas.ts';

function createTestContext() {
  const db = openDatabase(':memory:');
  let current = new Date('2026-01-01T10:00:00.000Z');
  const repo = new IdeaRepository(db, () => current);
  const advance = (ms: number) => {
    current = new Date(current.getTime() + ms);
  };
  return { db, repo, advance };
}

describe('IdeaRepository', () => {
  it('создаёт идею со статусом new, пустым описанием по умолчанию и текущими датами', () => {
    const { db, repo } = createTestContext();
    try {
      const idea = repo.create(7, { title: 'Бот для идей' });

      assert.equal(idea.id, 1);
      assert.equal(idea.ownerId, 7);
      assert.equal(idea.title, 'Бот для идей');
      assert.equal(idea.description, '');
      assert.equal(idea.status, 'new');
      assert.equal(idea.createdAt, '2026-01-01T10:00:00.000Z');
      assert.equal(idea.updatedAt, '2026-01-01T10:00:00.000Z');
    } finally {
      db.close();
    }
  });

  it('сохраняет описание, если оно передано', () => {
    const { db, repo } = createTestContext();
    try {
      const idea = repo.create(7, { title: 'Идея', description: 'MVP на Node.js' });
      assert.equal(idea.description, 'MVP на Node.js');
    } finally {
      db.close();
    }
  });

  it('возвращает идеи владельца от новых к старым и не смешивает владельцев', () => {
    const { db, repo, advance } = createTestContext();
    try {
      const first = repo.create(1, { title: 'Первая' });
      advance(1000);
      const second = repo.create(1, { title: 'Вторая' });
      advance(1000);
      repo.create(2, { title: 'Чужая' });
      advance(1000);
      const third = repo.create(1, { title: 'Третья' });

      const list = repo.listByOwner(1);
      assert.deepEqual(
        list.map((idea) => idea.id),
        [third.id, second.id, first.id],
      );
      assert.ok(list.every((idea) => idea.ownerId === 1));
    } finally {
      db.close();
    }
  });

  it('при одинаковом времени создания сортирует по id от новых к старым', () => {
    const { db, repo } = createTestContext();
    try {
      const first = repo.create(1, { title: 'Первая' });
      const second = repo.create(1, { title: 'Вторая' });
      const third = repo.create(1, { title: 'Третья' });

      assert.deepEqual(
        repo.listByOwner(1).map((idea) => idea.id),
        [third.id, second.id, first.id],
      );
    } finally {
      db.close();
    }
  });

  it('ограничивает список 20 идеями по умолчанию и поддерживает явный лимит', () => {
    const { db, repo, advance } = createTestContext();
    try {
      for (let i = 1; i <= 25; i += 1) {
        repo.create(1, { title: `Идея ${i}` });
        advance(1000);
      }

      const defaultList = repo.listByOwner(1);
      assert.equal(defaultList.length, 20);
      assert.equal(defaultList[0].title, 'Идея 25');
      assert.equal(defaultList[19].title, 'Идея 6');

      const limited = repo.listByOwner(1, 5);
      assert.deepEqual(
        limited.map((idea) => idea.title),
        ['Идея 25', 'Идея 24', 'Идея 23', 'Идея 22', 'Идея 21'],
      );
    } finally {
      db.close();
    }
  });

  it('возвращает идею по id только её владельцу', () => {
    const { db, repo } = createTestContext();
    try {
      const idea = repo.create(1, { title: 'Идея' });

      assert.equal(repo.getByIdForOwner(idea.id, 1)?.id, idea.id);
      assert.equal(repo.getByIdForOwner(idea.id, 2), null);
      assert.equal(repo.getByIdForOwner(999, 1), null);
    } finally {
      db.close();
    }
  });

  it('меняет статус идеи и обновляет updated_at, не трогая created_at', () => {
    const { db, repo, advance } = createTestContext();
    try {
      const idea = repo.create(1, { title: 'Идея' });
      advance(60_000);

      const updated = repo.updateStatus(idea.id, 1, 'in_progress');

      assert.ok(updated);
      assert.equal(updated.status, 'in_progress');
      assert.equal(updated.createdAt, '2026-01-01T10:00:00.000Z');
      assert.equal(updated.updatedAt, '2026-01-01T10:01:00.000Z');
    } finally {
      db.close();
    }
  });

  it('не позволяет чужому владельцу сменить статус идеи', () => {
    const { db, repo, advance } = createTestContext();
    try {
      const idea = repo.create(1, { title: 'Идея' });
      advance(60_000);

      assert.equal(repo.updateStatus(idea.id, 2, 'done'), null);
      assert.equal(repo.updateStatus(999, 1, 'done'), null);

      const stored = repo.getByIdForOwner(idea.id, 1);
      assert.equal(stored?.status, 'new');
      assert.equal(stored?.updatedAt, '2026-01-01T10:00:00.000Z');
    } finally {
      db.close();
    }
  });
});
