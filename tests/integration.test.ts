import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import {
  ACCESS_DENIED_TEXT,
  ADMIN_COMMAND_HELP,
  ADD_TITLE_PROMPT,
  WELCOME_TEXT,
  addDescriptionPrompt,
} from '../src/bot/texts.ts';
import {
  formatCard,
  listKeyboard,
  type InlineKeyboardMarkup,
} from '../src/bot/views.ts';
import {
  clickButton,
  createTestBot,
  lastCallbackAnswer,
  lastEditedText,
  lastSentText,
  sendMessage,
} from './helpers.ts';

function keyboardButtons(payload: Record<string, unknown>) {
  const keyboard = payload.reply_markup as InlineKeyboardMarkup;
  return keyboard.inline_keyboard.map((row) => row[0]);
}

describe('интеграционный сценарий альфы', () => {
  it('проходит /start → /add → /list → карточка → статус и переживает перезапуск', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idea-bot-e2e-'));
    const dbPath = join(dir, 'ideas.db');

    try {
      const first = createTestBot({ dbPath, adminUserId: 1 });

      // Первый запуск: главный администратор берётся из настройки
      await sendMessage(first.bot, 1, '/start');
      assert.equal(lastSentText(first.api), `${WELCOME_TEXT}\n${ADMIN_COMMAND_HELP}`);
      assert.equal(first.accessRepo.getMainAdmin(), 1);

      // Идея с описанием
      first.api.clear();
      await sendMessage(first.bot, 1, '/add');
      assert.equal(lastSentText(first.api), ADD_TITLE_PROMPT);
      await sendMessage(first.bot, 1, 'Идея с описанием');
      assert.equal(lastSentText(first.api), addDescriptionPrompt('Идея с описанием'));
      await sendMessage(first.bot, 1, 'Подробное описание идеи');

      const withDescription = first.ideas.listByOwner(1)[0];
      assert.equal(withDescription.title, 'Идея с описанием');
      assert.equal(withDescription.description, 'Подробное описание идеи');
      assert.equal(withDescription.status, 'new');
      assert.equal(lastSentText(first.api), formatCard(withDescription));

      // Идея без описания
      first.api.clear();
      await sendMessage(first.bot, 1, '/add');
      await sendMessage(first.bot, 1, 'Идея без описания');
      first.api.clear();
      await clickButton(first.bot, 1, 'add:skip', { messageId: 700 });

      const withoutDescription = first.ideas.listByOwner(1)[0];
      assert.equal(withoutDescription.title, 'Идея без описания');
      assert.equal(withoutDescription.description, '');
      assert.equal(lastEditedText(first.api), formatCard(withoutDescription));

      // /list показывает обе идеи от новых к старым
      first.api.clear();
      await sendMessage(first.bot, 1, '/list');
      assert.equal(lastSentText(first.api), 'Ваши идеи (2)');
      const listPayload = first.api.lastCall('sendMessage')?.payload ?? {};
      assert.deepEqual(listPayload.reply_markup, listKeyboard(first.ideas.listByOwner(1)));
      const listButtons = keyboardButtons(listPayload);
      assert.deepEqual(
        listButtons.map((button) => button.callback_data),
        [`open:${withoutDescription.id}`, `open:${withDescription.id}`],
      );
      assert.deepEqual(
        listButtons.map((button) => button.text),
        ['🆕 Идея без описания', '🆕 Идея с описанием'],
      );

      // Карточка из списка
      first.api.clear();
      await clickButton(first.bot, 1, `open:${withDescription.id}`, { messageId: 900 });
      assert.equal(first.api.callsOf('answerCallbackQuery').length, 1);
      assert.equal(lastEditedText(first.api), formatCard(withDescription));
      assert.ok(lastEditedText(first.api).includes('Подробное описание идеи'));

      // Смена статуса: новая → в работе → реализована
      first.api.clear();
      await clickButton(first.bot, 1, `status:${withDescription.id}:in_progress`, { messageId: 900 });
      assert.equal(lastCallbackAnswer(first.api).text, 'Статус: 🔨 В работе');
      assert.ok(lastEditedText(first.api).startsWith(`#${withDescription.id} · 🔨 В работе`));

      first.api.clear();
      await clickButton(first.bot, 1, `status:${withDescription.id}:done`, { messageId: 900 });
      assert.equal(lastCallbackAnswer(first.api).text, 'Статус: ✅ Реализована');
      assert.ok(lastEditedText(first.api).startsWith(`#${withDescription.id} · ✅ Реализована`));

      first.close();

      // «Перезапуск»: новый экземпляр бота на том же файле БД
      const second = createTestBot({ dbPath, adminUserId: 1 });
      try {
        await sendMessage(second.bot, 2, '/list');
        assert.equal(lastSentText(second.api), ACCESS_DENIED_TEXT);
        assert.equal(second.accessRepo.getMainAdmin(), 1);

        second.api.clear();
        await sendMessage(second.bot, 1, '/start');
        assert.equal(lastSentText(second.api), `${WELCOME_TEXT}\n${ADMIN_COMMAND_HELP}`);

        second.api.clear();
        await sendMessage(second.bot, 1, '/list');
        assert.equal(lastSentText(second.api), 'Ваши идеи (2)');

        const restartedButtons = keyboardButtons(
          second.api.lastCall('sendMessage')?.payload ?? {},
        );
        assert.deepEqual(
          restartedButtons.map((button) => button.text),
          ['🆕 Идея без описания', '✅ Идея с описанием'],
        );
        assert.deepEqual(
          restartedButtons.map((button) => button.callback_data),
          [`open:${withoutDescription.id}`, `open:${withDescription.id}`],
        );

        second.api.clear();
        await clickButton(second.bot, 1, `open:${withDescription.id}`, { messageId: 901 });
        const card = lastEditedText(second.api);
        assert.ok(card.includes('✅ Реализована'));
        assert.ok(card.includes('Подробное описание идеи'));
        assert.equal(card, formatCard(second.ideas.getByIdForOwner(withDescription.id, 1)!));
      } finally {
        second.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
