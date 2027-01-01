import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ADD_DESCRIPTION_MAX_LENGTH, ADD_TITLE_MAX_LENGTH } from '../src/bot/add-flow.ts';
import {
  ADD_CANCELLED_TEXT,
  ADD_SKIP_STALE_TEXT,
  ADD_TITLE_PROMPT,
  EMPTY_TITLE_PROMPT,
  HELP_TEXT,
  NOTHING_TO_CANCEL_TEXT,
  UNKNOWN_INPUT_TEXT,
  addDescriptionPrompt,
} from '../src/bot/texts.ts';
import {
  cardKeyboard,
  skipKeyboard,
} from '../src/bot/views.ts';
import {
  clickButton,
  createTestBot,
  lastCallbackAnswer,
  lastSentText,
  sendMessage,
  cardText,
  messageText,
  sentMessages,
} from './helpers.ts';

async function createOwnerBot() {
  const test = createTestBot();
  await sendMessage(test.bot, 1, '/start');
  test.api.clear();
  return test;
}

describe('пошаговый ввод идеи (/add)', () => {
  it('создаёт идею с заголовком и описанием и показывает карточку', async () => {
    const test = await createOwnerBot();
    try {
      await sendMessage(test.bot, 1, '/add');
      assert.equal(lastSentText(test.api), ADD_TITLE_PROMPT);

      await sendMessage(test.bot, 1, 'Бот для идей');
      assert.equal(lastSentText(test.api), addDescriptionPrompt('Бот для идей'));
      assert.deepEqual(sentMessages(test.api).at(-1)?.payload.reply_markup, skipKeyboard());

      await sendMessage(test.bot, 1, 'MVP на Node.js');

      const ideas = test.ideas.listByOwner(1);
      assert.equal(ideas.length, 1);
      const idea = ideas[0];
      assert.equal(idea.title, 'Бот для идей');
      assert.equal(idea.description, 'MVP на Node.js');
      assert.equal(idea.status, 'new');
      assert.equal(lastSentText(test.api), cardText(idea));
      assert.deepEqual(sentMessages(test.api).at(-1)?.payload.reply_markup, cardKeyboard(idea));
    } finally {
      test.close();
    }
  });

  it('создаёт идею без описания по кнопке «Пропустить»', async () => {
    const test = await createOwnerBot();
    try {
      await sendMessage(test.bot, 1, '/add');
      await sendMessage(test.bot, 1, 'Без описания');
      test.api.clear();

      await clickButton(test.bot, 1, 'add:skip', { messageId: 77 });

      assert.equal(test.api.callsOf('answerCallbackQuery').length, 1);
      const ideas = test.ideas.listByOwner(1);
      assert.equal(ideas.length, 1);
      assert.equal(ideas[0].description, '');
      assert.equal(ideas[0].status, 'new');

      const edit = test.api.lastCall('editMessageText');
      assert.ok(edit, 'ожидалось редактирование сообщения с кнопкой «Пропустить»');
      assert.equal(edit.payload.message_id, 77);
      assert.equal(messageText(edit.payload), cardText(ideas[0]));
      assert.deepEqual(edit.payload.reply_markup, cardKeyboard(ideas[0]));
      assert.equal(sentMessages(test.api).length, 0);
    } finally {
      test.close();
    }
  });

  it('не принимает пустой заголовок и повторно просит его ввести', async () => {
    const test = await createOwnerBot();
    try {
      await sendMessage(test.bot, 1, '/add');
      test.api.clear();

      await sendMessage(test.bot, 1, '    ');
      assert.equal(lastSentText(test.api), EMPTY_TITLE_PROMPT);
      assert.equal(test.ideas.listByOwner(1).length, 0);

      test.api.clear();
      await sendMessage(test.bot, 1, '  Всё же заголовок  ');
      assert.equal(lastSentText(test.api), addDescriptionPrompt('Всё же заголовок'));
      assert.equal(test.ideas.listByOwner(1).length, 0);
    } finally {
      test.close();
    }
  });

  it('отменяет ввод по /cancel и ничего не сохраняет', async () => {
    const test = await createOwnerBot();
    try {
      await sendMessage(test.bot, 1, '/add');
      await sendMessage(test.bot, 1, 'Заголовок');
      test.api.clear();

      await sendMessage(test.bot, 1, '/cancel');
      assert.equal(lastSentText(test.api), ADD_CANCELLED_TEXT);
      assert.equal(test.ideas.listByOwner(1).length, 0);

      test.api.clear();
      await sendMessage(test.bot, 1, 'Описание, которое уже не нужно');
      assert.equal(lastSentText(test.api), UNKNOWN_INPUT_TEXT);
      assert.equal(test.ideas.listByOwner(1).length, 0);
    } finally {
      test.close();
    }
  });

  it('/cancel вне диалога сообщает, что отменять нечего', async () => {
    const test = await createOwnerBot();
    try {
      await sendMessage(test.bot, 1, '/cancel');
      assert.equal(lastSentText(test.api), NOTHING_TO_CANCEL_TEXT);
    } finally {
      test.close();
    }
  });

  it('другая команда сбрасывает незавершённый ввод', async () => {
    const test = await createOwnerBot();
    try {
      await sendMessage(test.bot, 1, '/add');
      await sendMessage(test.bot, 1, 'Заголовок');
      test.api.clear();

      await sendMessage(test.bot, 1, '/help');
      assert.equal(lastSentText(test.api), HELP_TEXT);

      test.api.clear();
      await sendMessage(test.bot, 1, 'Описание');
      assert.equal(lastSentText(test.api), UNKNOWN_INPUT_TEXT);
      assert.equal(test.ideas.listByOwner(1).length, 0);
    } finally {
      test.close();
    }
  });

  it('неизвестная команда сбрасывает незавершённый ввод', async () => {
    const test = await createOwnerBot();
    try {
      await sendMessage(test.bot, 1, '/add');
      await sendMessage(test.bot, 1, 'Заголовок');
      test.api.clear();

      await sendMessage(test.bot, 1, '/unknown');
      assert.equal(lastSentText(test.api), UNKNOWN_INPUT_TEXT);

      test.api.clear();
      await sendMessage(test.bot, 1, 'Описание');
      assert.equal(lastSentText(test.api), UNKNOWN_INPUT_TEXT);
      assert.equal(test.ideas.listByOwner(1).length, 0);
    } finally {
      test.close();
    }
  });

  it('повторный /add начинает ввод заново', async () => {
    const test = await createOwnerBot();
    try {
      await sendMessage(test.bot, 1, '/add');
      await sendMessage(test.bot, 1, 'Старый заголовок');
      test.api.clear();

      await sendMessage(test.bot, 1, '/add');
      assert.equal(lastSentText(test.api), ADD_TITLE_PROMPT);

      await sendMessage(test.bot, 1, 'Новый заголовок');
      await sendMessage(test.bot, 1, 'Новое описание');

      const ideas = test.ideas.listByOwner(1);
      assert.equal(ideas.length, 1);
      assert.equal(ideas[0].title, 'Новый заголовок');
      assert.equal(ideas[0].description, 'Новое описание');
    } finally {
      test.close();
    }
  });

  it('обрезает слишком длинные заголовок и описание', async () => {
    const test = await createOwnerBot();
    try {
      const longTitle = 'Т'.repeat(250);
      const longDescription = 'О'.repeat(4000);
      const expectedTitle = `${'Т'.repeat(ADD_TITLE_MAX_LENGTH - 1)}…`;
      const expectedDescription = `${'О'.repeat(ADD_DESCRIPTION_MAX_LENGTH - 1)}…`;

      await sendMessage(test.bot, 1, '/add');
      await sendMessage(test.bot, 1, longTitle);
      assert.equal(lastSentText(test.api), addDescriptionPrompt(expectedTitle));

      await sendMessage(test.bot, 1, longDescription);

      const [idea] = test.ideas.listByOwner(1);
      assert.equal(idea.title, expectedTitle);
      assert.equal(idea.description, expectedDescription);
      assert.equal(Array.from(idea.title).length, ADD_TITLE_MAX_LENGTH);
      assert.equal(Array.from(idea.description).length, ADD_DESCRIPTION_MAX_LENGTH);
    } finally {
      test.close();
    }
  });

  it('кнопка «Пропустить» без активного шага описания ничего не создаёт', async () => {
    const test = await createOwnerBot();
    try {
      await clickButton(test.bot, 1, 'add:skip');
      let answer = lastCallbackAnswer(test.api);
      assert.equal(answer.text, ADD_SKIP_STALE_TEXT);
      assert.equal(answer.show_alert, true);
      assert.equal(test.ideas.listByOwner(1).length, 0);
      assert.equal(test.api.callsOf('editMessageText').length, 0);

      test.api.clear();
      await sendMessage(test.bot, 1, '/add');
      test.api.clear();
      await clickButton(test.bot, 1, 'add:skip');

      answer = lastCallbackAnswer(test.api);
      assert.equal(answer.text, ADD_SKIP_STALE_TEXT);
      assert.equal(test.ideas.listByOwner(1).length, 0);
      assert.equal(test.api.callsOf('editMessageText').length, 0);
    } finally {
      test.close();
    }
  });
});
