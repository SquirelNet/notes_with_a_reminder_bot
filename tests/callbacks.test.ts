import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ADD_SKIP_STALE_TEXT,
  IDEA_NOT_FOUND_TEXT,
  UNKNOWN_ACTION_TEXT,
  UNKNOWN_STATUS_TEXT,
} from '../src/bot/texts.ts';
import {
  cardKeyboard,
  type InlineKeyboardMarkup,
} from '../src/bot/views.ts';
import {
  clickButton,
  createTestBot,
  lastCallbackAnswer,
  lastEditedText,
  cardText,
  messageText,
  sentMessages,
} from './helpers.ts';

function callbackButtons(payload: Record<string, unknown>): string[] {
  const keyboard = payload.reply_markup as InlineKeyboardMarkup;
  return keyboard.inline_keyboard.flat().map((button) => button.callback_data);
}

describe('callback open:<id>', () => {
  it('открывает карточку своей идеи, редактируя сообщение', async () => {
    const test = createTestBot({ users: [1, 2] });
    try {
      const idea = test.ideas.create(1, { title: 'Моя идея', description: 'Описание идеи' });
      test.api.clear();

      await clickButton(test.bot, 1, `open:${idea.id}`, { messageId: 42 });

      assert.equal(test.api.callsOf('answerCallbackQuery').length, 1);
      const edit = test.api.lastCall('editMessageText');
      assert.ok(edit);
      assert.equal(edit.payload.chat_id, 1);
      assert.equal(edit.payload.message_id, 42);
      assert.equal(messageText(edit.payload), cardText(idea));
      assert.ok(messageText(edit.payload).includes('Описание идеи'));
      assert.deepEqual(edit.payload.reply_markup, cardKeyboard(idea));
      assert.equal(sentMessages(test.api).length, 0);
    } finally {
      test.close();
    }
  });

  it('Чужая идея недоступна', async () => {
    const test = createTestBot({ users: [1, 2] });
    try {
      const foreign = test.ideas.create(2, { title: 'Чужая идея' });
      test.api.clear();

      await clickButton(test.bot, 1, `open:${foreign.id}`, { messageId: 42 });

      const answer = lastCallbackAnswer(test.api);
      assert.equal(answer.text, IDEA_NOT_FOUND_TEXT);
      assert.equal(answer.show_alert, true);
      assert.equal(test.api.callsOf('editMessageText').length, 0);
      assert.equal(sentMessages(test.api).length, 0);
    } finally {
      test.close();
    }
  });

  it('не показывает несуществующую идею или идею с некорректным id', async () => {
    const test = createTestBot({ users: [1] });
    try {
      for (const data of ['open:99999', 'open:abc', 'open:', 'open:-1']) {
        test.api.clear();
        await clickButton(test.bot, 1, data);

        const answer = lastCallbackAnswer(test.api);
        assert.equal(answer.text, IDEA_NOT_FOUND_TEXT, data);
        assert.equal(test.api.callsOf('editMessageText').length, 0, data);
        assert.equal(sentMessages(test.api).length, 0, data);
      }
    } finally {
      test.close();
    }
  });
});

describe('callback status:<id>:<code>', () => {
  it('Перевод идеи в работу', async () => {
    const test = createTestBot({ users: [1, 2] });
    try {
      const idea = test.ideas.create(1, { title: 'Моя идея', description: 'Описание' });
      test.api.clear();

      await clickButton(test.bot, 1, `status:${idea.id}:in_progress`, { messageId: 43 });

      assert.equal(lastCallbackAnswer(test.api).text, 'Статус: 🔨 В работе');
      const updated = test.ideas.getByIdForOwner(idea.id, 1);
      assert.ok(updated);
      assert.equal(updated.status, 'in_progress');

      const edit = test.api.lastCall('editMessageText');
      assert.ok(edit);
      assert.equal(edit.payload.message_id, 43);
      assert.ok(messageText(edit.payload).startsWith(`#${idea.id} · 🔨 В работе`));
      assert.equal(messageText(edit.payload), cardText(updated));
      assert.deepEqual(edit.payload.reply_markup, cardKeyboard(updated));

      const callbacks = callbackButtons(edit.payload);
      assert.ok(!callbacks.includes(`status:${idea.id}:in_progress`));
      assert.ok(callbacks.includes(`status:${idea.id}:done`));
      assert.equal(sentMessages(test.api).length, 0);
    } finally {
      test.close();
    }
  });

  it('Завершение идеи', async () => {
    const test = createTestBot({ users: [1] });
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      test.ideas.updateStatus(idea.id, 1, 'in_progress');

      await clickButton(test.bot, 1, `status:${idea.id}:done`, { messageId: 5 });

      assert.equal(test.ideas.getByIdForOwner(idea.id, 1)?.status, 'done');
      assert.ok(lastEditedText(test.api).startsWith(`#${idea.id} · ✅ Реализована`));
    } finally {
      test.close();
    }
  });

  it('Возврат из завершённого статуса', async () => {
    const test = createTestBot({ users: [1] });
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });

      await clickButton(test.bot, 1, `status:${idea.id}:done`, { messageId: 5 });
      assert.equal(test.ideas.getByIdForOwner(idea.id, 1)?.status, 'done');
      assert.equal(lastCallbackAnswer(test.api).text, 'Статус: ✅ Реализована');
      assert.ok(lastEditedText(test.api).includes('✅ Реализована'));

      await clickButton(test.bot, 1, `status:${idea.id}:in_progress`, { messageId: 5 });
      assert.equal(test.ideas.getByIdForOwner(idea.id, 1)?.status, 'in_progress');

      await clickButton(test.bot, 1, `status:${idea.id}:dropped`, { messageId: 5 });
      assert.equal(test.ideas.getByIdForOwner(idea.id, 1)?.status, 'dropped');
      assert.equal(lastCallbackAnswer(test.api).text, 'Статус: 🗑 Заброшена');

      await clickButton(test.bot, 1, `status:${idea.id}:in_progress`, { messageId: 5 });
      assert.equal(test.ideas.getByIdForOwner(idea.id, 1)?.status, 'in_progress');
      assert.equal(lastCallbackAnswer(test.api).text, 'Статус: 🔨 В работе');
      assert.ok(lastEditedText(test.api).includes('🔨 В работе'));
    } finally {
      test.close();
    }
  });

  it('поддерживает все пять статусов', async () => {
    const test = createTestBot({ users: [1] });
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      for (const status of ['deferred', 'in_progress', 'done', 'dropped', 'new'] as const) {
        test.api.clear();
        await clickButton(test.bot, 1, `status:${idea.id}:${status}`, { messageId: 5 });
        assert.equal(test.ideas.getByIdForOwner(idea.id, 1)?.status, status);
        assert.equal(test.api.callsOf('answerCallbackQuery').length, 1);
      }
    } finally {
      test.close();
    }
  });

  it('не даёт сменить статус чужой или несуществующей идеи', async () => {
    const test = createTestBot({ users: [1, 2] });
    try {
      const foreign = test.ideas.create(2, { title: 'Чужая идея' });
      test.api.clear();

      await clickButton(test.bot, 1, `status:${foreign.id}:done`, { messageId: 8 });
      assert.equal(lastCallbackAnswer(test.api).text, IDEA_NOT_FOUND_TEXT);
      assert.equal(lastCallbackAnswer(test.api).show_alert, true);
      assert.equal(test.ideas.getByIdForOwner(foreign.id, 2)?.status, 'new');
      assert.equal(test.api.callsOf('editMessageText').length, 0);

      test.api.clear();
      await clickButton(test.bot, 1, 'status:99999:done', { messageId: 8 });
      assert.equal(lastCallbackAnswer(test.api).text, IDEA_NOT_FOUND_TEXT);
      assert.equal(test.api.callsOf('editMessageText').length, 0);

      test.api.clear();
      await clickButton(test.bot, 1, 'status:abc:done', { messageId: 8 });
      assert.equal(lastCallbackAnswer(test.api).text, IDEA_NOT_FOUND_TEXT);
      assert.equal(test.api.callsOf('editMessageText').length, 0);
    } finally {
      test.close();
    }
  });

  it('отклоняет неизвестный код статуса, не меняя идею', async () => {
    const test = createTestBot({ users: [1] });
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      test.api.clear();

      await clickButton(test.bot, 1, `status:${idea.id}:bogus`, { messageId: 8 });

      assert.equal(lastCallbackAnswer(test.api).text, UNKNOWN_STATUS_TEXT);
      assert.equal(test.ideas.getByIdForOwner(idea.id, 1)?.status, 'new');
      assert.equal(test.api.callsOf('editMessageText').length, 0);
    } finally {
      test.close();
    }
  });
});

describe('ошибки редактирования и неизвестные действия', () => {
  it('игнорирует ошибку «message is not modified» и не шлёт дубль карточки', async () => {
    const test = createTestBot({ users: [1] });
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      test.api.setEditBehavior('not-modified');
      test.api.clear();

      await clickButton(test.bot, 1, `open:${idea.id}`, { messageId: 50 });

      assert.equal(test.api.callsOf('answerCallbackQuery').length, 1);
      assert.equal(test.api.callsOf('editMessageText').length, 1);
      assert.equal(sentMessages(test.api).length, 0);
    } finally {
      test.close();
    }
  });

  it('если сообщение нельзя отредактировать, отправляет карточку новым сообщением', async () => {
    const test = createTestBot({ users: [1] });
    try {
      const idea = test.ideas.create(1, { title: 'Идея', description: 'Описание' });
      test.api.setEditBehavior('unavailable');
      test.api.clear();

      await clickButton(test.bot, 1, `open:${idea.id}`, { messageId: 51 });

      assert.equal(test.api.callsOf('answerCallbackQuery').length, 1);
      assert.equal(test.api.callsOf('editMessageText').length, 1);
      const sent = sentMessages(test.api).at(-1);
      assert.ok(sent);
      assert.equal(sent.payload.chat_id, 1);
      assert.equal(messageText(sent.payload), cardText(idea));
      assert.deepEqual(sent.payload.reply_markup, cardKeyboard(idea));
    } finally {
      test.close();
    }
  });

  it('при ошибке редактирования после смены статуса отправляет обновлённую карточку', async () => {
    const test = createTestBot({ users: [1] });
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      test.api.setEditBehavior('unavailable');
      test.api.clear();

      await clickButton(test.bot, 1, `status:${idea.id}:done`, { messageId: 52 });

      assert.equal(test.ideas.getByIdForOwner(idea.id, 1)?.status, 'done');
      const updated = test.ideas.getByIdForOwner(idea.id, 1);
      assert.ok(updated);
      const sent = sentMessages(test.api).at(-1);
      assert.ok(sent);
      assert.equal(messageText(sent.payload), cardText(updated));
      assert.deepEqual(sent.payload.reply_markup, cardKeyboard(updated));
    } finally {
      test.close();
    }
  });

  it('отвечает на неизвестное действие по кнопке', async () => {
    const test = createTestBot({ users: [1] });
    try {
      await clickButton(test.bot, 1, 'something-else');

      assert.equal(lastCallbackAnswer(test.api).text, UNKNOWN_ACTION_TEXT);
      assert.equal(test.api.callsOf('editMessageText').length, 0);
      assert.equal(sentMessages(test.api).length, 0);
    } finally {
      test.close();
    }
  });

  it('добавляет ответ на add:skip без активного ввода', async () => {
    const test = createTestBot({ users: [1] });
    try {
      await clickButton(test.bot, 1, 'add:skip');

      const answer = lastCallbackAnswer(test.api);
      assert.equal(answer.text, ADD_SKIP_STALE_TEXT);
      assert.equal(answer.show_alert, true);
      assert.equal(test.ideas.listByOwner(1).length, 0);
      assert.equal(test.api.callsOf('editMessageText').length, 0);
    } finally {
      test.close();
    }
  });
});
