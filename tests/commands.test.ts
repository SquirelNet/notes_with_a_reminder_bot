import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  EMPTY_LIST_TEXT,
  HELP_TEXT,
  UNKNOWN_INPUT_TEXT,
  WELCOME_TEXT,
} from '../src/bot/texts.ts';
import {
  listKeyboard,
  listMessageText,
  type InlineKeyboardMarkup,
} from '../src/bot/views.ts';
import { createTestBot, lastSentText, sendMessage } from './helpers.ts';

describe('команды /start и /help', () => {
  it('/start приветствует и перечисляет команды', async () => {
    const test = createTestBot({ allowedUserIds: [1, 2] });
    try {
      await sendMessage(test.bot, 1, '/start');

      const payload = test.api.lastCall('sendMessage')?.payload;
      assert.equal(payload?.text, WELCOME_TEXT);
      assert.equal(payload?.chat_id, 1);
      for (const command of ['/add', '/list', '/help', '/cancel']) {
        assert.ok(lastSentText(test.api).includes(command), command);
      }
    } finally {
      test.close();
    }
  });

  it('/help показывает справку со списком команд', async () => {
    const test = createTestBot({ allowedUserIds: [1] });
    try {
      await sendMessage(test.bot, 1, '/help');

      assert.equal(lastSentText(test.api), HELP_TEXT);
      for (const command of ['/add', '/list', '/help', '/cancel']) {
        assert.ok(lastSentText(test.api).includes(command), command);
      }
    } finally {
      test.close();
    }
  });
});

describe('команда /list', () => {
  it('без идей сообщает об этом и подсказывает /add', async () => {
    const test = createTestBot({ allowedUserIds: [1] });
    try {
      await sendMessage(test.bot, 1, '/list');

      const payload = test.api.lastCall('sendMessage')?.payload;
      assert.equal(payload?.text, EMPTY_LIST_TEXT);
      assert.equal(payload?.reply_markup, undefined);
    } finally {
      test.close();
    }
  });

  it('показывает идеи кнопками со статусами от новых к старым', async () => {
    const test = createTestBot({ allowedUserIds: [1] });
    try {
      const first = test.ideas.create(1, { title: 'Первая' });
      const second = test.ideas.create(1, { title: 'Вторая' });
      test.ideas.updateStatus(second.id, 1, 'in_progress');
      test.api.clear();

      await sendMessage(test.bot, 1, '/list');

      const payload = test.api.lastCall('sendMessage')?.payload;
      assert.equal(payload?.text, listMessageText(2));
      assert.deepEqual(payload?.reply_markup, listKeyboard(test.ideas.listByOwner(1)));

      const keyboard = payload?.reply_markup as InlineKeyboardMarkup;
      const buttons = keyboard.inline_keyboard.map((row) => row[0]);
      assert.deepEqual(
        buttons.map((button) => button.callback_data),
        [`open:${second.id}`, `open:${first.id}`],
      );
      assert.deepEqual(
        buttons.map((button) => button.text),
        ['🔨 Вторая', '🆕 Первая'],
      );
    } finally {
      test.close();
    }
  });

  it('ограничивает список 20 самыми новыми идеями', async () => {
    const test = createTestBot({ allowedUserIds: [1] });
    try {
      for (let index = 1; index <= 25; index += 1) {
        test.ideas.create(1, { title: `Идея ${index}` });
      }
      test.api.clear();

      await sendMessage(test.bot, 1, '/list');

      const payload = test.api.lastCall('sendMessage')?.payload;
      assert.equal(payload?.text, listMessageText(20));
      const keyboard = payload?.reply_markup as InlineKeyboardMarkup;
      assert.equal(keyboard.inline_keyboard.length, 20);
      assert.equal(keyboard.inline_keyboard[0][0].text, '🆕 Идея 25');
      assert.equal(keyboard.inline_keyboard[19][0].text, '🆕 Идея 6');
    } finally {
      test.close();
    }
  });

  it('показывает только идеи текущего пользователя', async () => {
    const test = createTestBot({ allowedUserIds: [1, 2] });
    try {
      test.ideas.create(2, { title: 'Чужая идея' });

      await sendMessage(test.bot, 1, '/list');
      assert.equal(lastSentText(test.api), EMPTY_LIST_TEXT);

      test.api.clear();
      await sendMessage(test.bot, 2, '/list');
      const payload = test.api.lastCall('sendMessage')?.payload;
      assert.equal(payload?.text, listMessageText(1));
      const keyboard = payload?.reply_markup as InlineKeyboardMarkup;
      assert.equal(keyboard.inline_keyboard[0][0].text, '🆕 Чужая идея');
    } finally {
      test.close();
    }
  });
});

describe('fallback для неизвестного ввода', () => {
  it('текст вне диалога отвечает подсказкой и не создаёт идею', async () => {
    const test = createTestBot({ allowedUserIds: [1] });
    try {
      await sendMessage(test.bot, 1, 'придумать бы что-нибудь');

      assert.equal(lastSentText(test.api), UNKNOWN_INPUT_TEXT);
      for (const command of ['/add', '/list', '/help']) {
        assert.ok(lastSentText(test.api).includes(command), command);
      }
      assert.equal(test.ideas.listByOwner(1).length, 0);
    } finally {
      test.close();
    }
  });

  it('неизвестная команда отвечает подсказкой и не создаёт идею', async () => {
    const test = createTestBot({ allowedUserIds: [1] });
    try {
      await sendMessage(test.bot, 1, '/unknown');
      assert.equal(lastSentText(test.api), UNKNOWN_INPUT_TEXT);

      await sendMessage(test.bot, 1, '/unknown@idea_test_bot');
      assert.equal(lastSentText(test.api), UNKNOWN_INPUT_TEXT);

      assert.equal(test.ideas.listByOwner(1).length, 0);
    } finally {
      test.close();
    }
  });
});
