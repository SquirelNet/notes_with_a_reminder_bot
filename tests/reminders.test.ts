import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { AccessRepository } from '../src/db/access.ts';
import { openDatabase } from '../src/db/connection.ts';
import { IdeaRepository } from '../src/db/ideas.ts';
import { ReminderRepository } from '../src/db/reminders.ts';

function createRepos(now: () => Date) {
  const db = openDatabase(':memory:');
  const access = new AccessRepository(db, now);
  access.addUser(1);
  access.addUser(2);
  return {
    db,
    ideas: new IdeaRepository(db, now),
    reminders: new ReminderRepository(db, now),
  };
}

function countReminders(db: ReturnType<typeof openDatabase>): number {
  const row = db.prepare('SELECT COUNT(*) AS count FROM reminders').get() as { count: number };
  return Number(row.count);
}

describe('ReminderRepository', () => {
  it('устанавливает напоминание и читает его владельцем', () => {
    const now = () => new Date('2026-03-01T10:00:00.000Z');
    const { db, ideas, reminders } = createRepos(now);
    try {
      const idea = ideas.create(1, { title: 'Идея' });

      const reminder = reminders.setForIdea(idea.id, 1, '2026-03-01T12:00:00.000Z');

      assert.ok(reminder.id > 0);
      assert.equal(reminder.ideaId, idea.id);
      assert.equal(reminder.ownerId, 1);
      assert.equal(reminder.remindAt, '2026-03-01T12:00:00.000Z');
      assert.equal(reminder.createdAt, '2026-03-01T10:00:00.000Z');
      assert.deepEqual(reminders.getForIdea(idea.id, 1), reminder);
    } finally {
      db.close();
    }
  });

  it('не показывает напоминание чужому владельцу', () => {
    const { db, ideas, reminders } = createRepos(() => new Date('2026-03-01T10:00:00.000Z'));
    try {
      const idea = ideas.create(1, { title: 'Идея' });
      reminders.setForIdea(idea.id, 1, '2026-03-01T12:00:00.000Z');

      assert.equal(reminders.getForIdea(idea.id, 2), null);
      assert.equal(reminders.getForIdea(999, 1), null);
    } finally {
      db.close();
    }
  });

  it('переназначение меняет срок в единственной строке и не создаёт вторую', () => {
    const now = () => new Date('2026-03-01T10:00:00.000Z');
    const { db, ideas, reminders } = createRepos(now);
    try {
      const idea = ideas.create(1, { title: 'Идея' });
      const first = reminders.setForIdea(idea.id, 1, '2026-03-01T12:00:00.000Z');

      const second = reminders.setForIdea(idea.id, 1, '2026-03-04T10:00:00.000Z');

      assert.equal(countReminders(db), 1);
      assert.equal(second.id, first.id);
      assert.equal(second.ideaId, idea.id);
      assert.equal(second.remindAt, '2026-03-04T10:00:00.000Z');
      assert.equal(reminders.getForIdea(idea.id, 1)?.remindAt, '2026-03-04T10:00:00.000Z');

      assert.deepEqual(reminders.listDue('2026-03-01T12:00:00.000Z'), []);
    } finally {
      db.close();
    }
  });

  it('listDue возвращает только наступившие сроки по возрастанию срока и идеями', () => {
    const now = () => new Date('2026-03-01T10:00:00.000Z');
    const { db, ideas, reminders } = createRepos(now);
    try {
      const later = ideas.create(1, { title: 'Позже' });
      const sameTimeA = ideas.create(1, { title: 'Одновременно A' });
      const sameTimeB = ideas.create(2, { title: 'Одновременно B' });
      const due = ideas.create(1, { title: 'Пора', description: 'Описание' });
      const future = ideas.create(1, { title: 'Будущее' });

      reminders.setForIdea(later.id, 1, '2026-03-01T11:00:00.000Z');
      reminders.setForIdea(sameTimeB.id, 2, '2026-03-01T10:00:00.000Z');
      reminders.setForIdea(sameTimeA.id, 1, '2026-03-01T10:00:00.000Z');
      reminders.setForIdea(due.id, 1, '2026-03-01T09:00:00.000Z');
      reminders.setForIdea(future.id, 1, '2026-03-01T10:00:00.001Z');

      const result = reminders.listDue('2026-03-01T10:00:00.000Z');

      assert.deepEqual(
        result.map((item) => item.idea.title),
        ['Пора', 'Одновременно B', 'Одновременно A'],
      );
      assert.equal(result[0].idea.description, 'Описание');
      assert.equal(result[0].idea.ownerId, 1);
      assert.equal(result[0].reminder.remindAt, '2026-03-01T09:00:00.000Z');
      assert.equal(result[1].idea.ownerId, 2);
      assert.equal(result[2].idea.ownerId, 1);
    } finally {
      db.close();
    }
  });

  it('listDue отдаёт идею с актуальным статусом', () => {
    const now = () => new Date('2026-03-01T10:00:00.000Z');
    const { db, ideas, reminders } = createRepos(now);
    try {
      const idea = ideas.create(1, { title: 'Идея' });
      reminders.setForIdea(idea.id, 1, '2026-03-01T11:00:00.000Z');
      ideas.updateStatus(idea.id, 1, 'done');

      const [item] = reminders.listDue('2026-03-01T11:00:00.000Z');

      assert.equal(item.idea.id, idea.id);
      assert.equal(item.idea.status, 'done');
    } finally {
      db.close();
    }
  });

  it('deleteIfUnchanged удаляет только напоминание с тем же сроком', () => {
    const now = () => new Date('2026-03-01T10:00:00.000Z');
    const { db, ideas, reminders } = createRepos(now);
    try {
      const idea = ideas.create(1, { title: 'Идея' });
      const old = reminders.setForIdea(idea.id, 1, '2026-03-01T11:00:00.000Z');
      reminders.setForIdea(idea.id, 1, '2026-03-01T12:00:00.000Z');

      assert.equal(reminders.deleteIfUnchanged(old), false);
      assert.equal(reminders.getForIdea(idea.id, 1)?.remindAt, '2026-03-01T12:00:00.000Z');

      const current = reminders.getForIdea(idea.id, 1);
      assert.ok(current);
      assert.equal(reminders.deleteIfUnchanged(current), true);
      assert.equal(reminders.getForIdea(idea.id, 1), null);
      assert.equal(reminders.deleteIfUnchanged(current), false);
    } finally {
      db.close();
    }
  });

  it('сохраняет напоминание в файловой БД между открытиями', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idea-bot-reminders-'));
    const dbPath = join(dir, 'ideas.db');
    const now = () => new Date('2026-03-01T10:00:00.000Z');
    try {
      const first = openDatabase(dbPath);
      let ideaId: number;
      try {
        new AccessRepository(first, now).addUser(1);
        const idea = new IdeaRepository(first, now).create(1, { title: 'Идея' });
        ideaId = idea.id;
        new ReminderRepository(first, now).setForIdea(idea.id, 1, '2026-03-01T12:00:00.000Z');
      } finally {
        first.close();
      }

      const second = openDatabase(dbPath);
      try {
        const reminders = new ReminderRepository(second, now);
        assert.equal(reminders.getForIdea(ideaId, 1)?.remindAt, '2026-03-01T12:00:00.000Z');
        const due = reminders.listDue('2026-03-01T12:00:00.000Z');
        assert.equal(due.length, 1);
        assert.equal(due[0].idea.id, ideaId);
        assert.equal(due[0].idea.title, 'Идея');
      } finally {
        second.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
