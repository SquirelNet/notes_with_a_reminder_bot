import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';

import {
  ACCESS_DENIED_TEXT,
  ADMIN_COMMAND_HELP,
  EMPTY_LIST_TEXT,
  WELCOME_TEXT,
} from '../src/bot/texts.ts';
import { loadConfig } from '../src/config.ts';
import { MIGRATIONS, applyMigrations } from '../src/db/connection.ts';
import {
  clickButton,
  createTestBot,
  lastCallbackAnswer,
  lastSentText,
  sendMessage,
  sentMessages,
} from './helpers.ts';

async function withDbFile(run: (dbPath: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'idea-bot-access-'));
  try {
    await run(join(dir, 'ideas.db'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('доступ по списку пользователей в базе', () => {
  it('Запуск на новой базе', async () => {
    const test = createTestBot({ adminUserId: 100 });
    try {
      await sendMessage(test.bot, 100, '/start@idea_test_bot payload');

      // Администратору приветствие дополнительно подсказывает /admin.
      assert.equal(lastSentText(test.api), `${WELCOME_TEXT}\n${ADMIN_COMMAND_HELP}`);
      assert.equal(test.accessRepo.getMainAdmin(), 100);
    } finally {
      test.close();
    }
  });

  it('Смена главного администратора', async () => {
    await withDbFile(async (dbPath) => {
      createTestBot({ dbPath, adminUserId: 100 }).close();

      const test = createTestBot({ dbPath, adminUserId: 200 });
      try {
        assert.equal(test.accessRepo.getMainAdmin(), 200);

        await sendMessage(test.bot, 200, '/start');
        assert.equal(lastSentText(test.api), `${WELCOME_TEXT}\n${ADMIN_COMMAND_HELP}`);

        await sendMessage(test.bot, 100, '/list');
        assert.equal(lastSentText(test.api), EMPTY_LIST_TEXT);
      } finally {
        test.close();
      }
    });
  });

  it('Посторонний пользователь', async () => {
    const test = createTestBot({ adminUserId: 100 });
    try {
      const idea = test.ideas.create(100, { title: 'Идея администратора' });

      for (const text of ['/list', '/add', '/startle', 'хочу записать идею']) {
        test.api.clear();
        await sendMessage(test.bot, 300, text);
        assert.equal(lastSentText(test.api), ACCESS_DENIED_TEXT);
      }

      test.api.clear();
      await clickButton(test.bot, 300, `open:${idea.id}`);
      assert.equal(lastCallbackAnswer(test.api).text, ACCESS_DENIED_TEXT);
      assert.equal(test.api.callsOf('editMessageText').length, 0);
      assert.equal(sentMessages(test.api).length, 0);

      assert.equal(test.accessRepo.isUser(300), false);
      assert.equal(test.ideas.listByOwner(300).length, 0);
    } finally {
      test.close();
    }
  });

  it('Старая настройка игнорируется', async () => {
    const config = loadConfig({
      BOT_TOKEN: 'token',
      ADMIN_USER_ID: '100',
      ALLOWED_USER_IDS: '300',
    });
    const test = createTestBot({ adminUserId: config.adminUserId });
    try {
      await sendMessage(test.bot, 300, '/list');

      assert.equal(lastSentText(test.api), ACCESS_DENIED_TEXT);
    } finally {
      test.close();
    }
  });

  it('Пользователи и данные после обновления', async () => {
    await withDbFile(async (dbPath) => {
      const old = new DatabaseSync(dbPath);
      applyMigrations(old, MIGRATIONS.slice(0, 1));
      old.exec(`
        INSERT INTO allowed_users (telegram_id, added_at) VALUES (7, '2026-01-01T00:00:00.000Z');
        INSERT INTO ideas (owner_id, title, created_at, updated_at)
        VALUES (7, 'Старая идея', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
        INSERT INTO reminders (idea_id, owner_id, remind_at, created_at)
        VALUES (1, 7, '2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      `);
      old.close();

      const test = createTestBot({ dbPath, adminUserId: 100 });
      try {
        await sendMessage(test.bot, 7, '/start');

        assert.equal(lastSentText(test.api), WELCOME_TEXT);
        assert.equal(test.ideas.listByOwner(7)[0]?.title, 'Старая идея');
        assert.ok(test.reminders.getForIdea(1, 7));
      } finally {
        test.close();
      }
    });
  });

  it('Идеи другого пользователя не видны', async () => {
    const test = createTestBot({ users: [2] });
    try {
      test.ideas.create(1, { title: 'Чужая идея' });

      await sendMessage(test.bot, 2, '/list');

      assert.equal(lastSentText(test.api), EMPTY_LIST_TEXT);
    } finally {
      test.close();
    }
  });
});
