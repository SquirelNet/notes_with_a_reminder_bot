import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import {
  ACCESS_DENIED_TEXT,
  EMPTY_LIST_TEXT,
  WELCOME_TEXT,
} from '../src/bot/texts.ts';
import {
  clickButton,
  createTestBot,
  lastCallbackAnswer,
  lastSentText,
  sendMessage,
} from './helpers.ts';

describe('доступ по allowlist из настроек', () => {
  it('пускает пользователя из списка и приветствует его командами', async () => {
    const test = createTestBot({ allowedUserIds: [100] });
    try {
      await sendMessage(test.bot, 100, '/start');

      assert.equal(lastSentText(test.api), WELCOME_TEXT);
      assert.ok(lastSentText(test.api).includes('/add'));
      assert.equal(test.api.callsOf('answerCallbackQuery').length, 0);
    } finally {
      test.close();
    }
  });

  it('отказывает постороннему в командах и тексте и не создаёт владельца', async () => {
    const test = createTestBot({ allowedUserIds: [100] });
    try {
      await sendMessage(test.bot, 300, '/start');
      assert.equal(lastSentText(test.api), ACCESS_DENIED_TEXT);
      assert.equal(test.accessRepo.getOwner(), null);

      await sendMessage(test.bot, 300, '/list');
      assert.equal(lastSentText(test.api), ACCESS_DENIED_TEXT);

      await sendMessage(test.bot, 300, 'хочу записать идею');
      assert.equal(lastSentText(test.api), ACCESS_DENIED_TEXT);

      assert.equal(test.ideas.listByOwner(300).length, 0);
    } finally {
      test.close();
    }
  });

  it('отказывает постороннему в нажатии inline-кнопки', async () => {
    const test = createTestBot({ allowedUserIds: [100] });
    try {
      const idea = test.ideas.create(100, { title: 'Идея владельца' });

      await clickButton(test.bot, 300, `open:${idea.id}`);

      const answer = lastCallbackAnswer(test.api);
      assert.equal(answer.text, ACCESS_DENIED_TEXT);
      assert.equal(test.api.callsOf('editMessageText').length, 0);
      assert.equal(test.api.callsOf('sendMessage').length, 0);
    } finally {
      test.close();
    }
  });
});

describe('доступ при пустом allowlist (назначение владельца)', () => {
  it('назначает владельцем первого, кто отправил /start, и приветствует его', async () => {
    const test = createTestBot();
    try {
      await sendMessage(test.bot, 100, '/start');

      assert.equal(test.accessRepo.getOwner(), 100);
      assert.equal(lastSentText(test.api), WELCOME_TEXT);
    } finally {
      test.close();
    }
  });

  it('отказывает второму пользователю и не перезаписывает владельца', async () => {
    const test = createTestBot();
    try {
      await sendMessage(test.bot, 100, '/start');
      test.api.clear();

      await sendMessage(test.bot, 200, '/start');

      assert.equal(lastSentText(test.api), ACCESS_DENIED_TEXT);
      assert.equal(test.accessRepo.getOwner(), 100);

      test.api.clear();
      await sendMessage(test.bot, 100, '/list');
      assert.equal(lastSentText(test.api), EMPTY_LIST_TEXT);
    } finally {
      test.close();
    }
  });

  it('назначает владельца один раз: повторный /start ничего не меняет', async () => {
    const test = createTestBot();
    try {
      await sendMessage(test.bot, 100, '/start');
      await sendMessage(test.bot, 100, '/start');
      await sendMessage(test.bot, 200, '/start');

      assert.equal(test.accessRepo.getOwner(), 100);
      assert.deepEqual(test.accessRepo.getOwner(), 100);
    } finally {
      test.close();
    }
  });

  it('понимает /start с упоминанием бота (@username) и полезной нагрузкой', async () => {
    const test = createTestBot();
    try {
      await sendMessage(test.bot, 100, '/start@idea_test_bot payload');

      assert.equal(test.accessRepo.getOwner(), 100);
      assert.equal(lastSentText(test.api), WELCOME_TEXT);
    } finally {
      test.close();
    }
  });

  it('владелец сохраняется после перезапуска бота', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idea-bot-owner-'));
    const dbPath = join(dir, 'ideas.db');
    try {
      const first = createTestBot({ dbPath });
      await sendMessage(first.bot, 100, '/start');
      first.close();

      const second = createTestBot({ dbPath });
      try {
        await sendMessage(second.bot, 200, '/start');
        assert.equal(lastSentText(second.api), ACCESS_DENIED_TEXT);
        assert.equal(second.accessRepo.getOwner(), 100);

        second.api.clear();
        await sendMessage(second.bot, 100, '/start');
        assert.equal(lastSentText(second.api), WELCOME_TEXT);
      } finally {
        second.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
