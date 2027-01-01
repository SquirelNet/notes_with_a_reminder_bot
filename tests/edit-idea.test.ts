import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import type { InputRichMessage } from 'grammy/types';

import * as texts from '../src/bot/texts.ts';
import { cardKeyboard, cardMessage } from '../src/bot/views.ts';
import type { Idea } from '../src/db/ideas.ts';
import {
  cardText,
  clickButton,
  createTestBot,
  DEFAULT_ADMIN_ID,
  lastSent,
  lastSentText,
  messageText,
  sendMessage,
  type TestBot,
} from './helpers.ts';

const BOT = '@idea_test_bot';

/** Тексты, которые кнопки ✏️ карточки вставят в поле ввода: заголовок, затем описание. */
function pencilQueries(card: InputRichMessage): string[] {
  return (card.blocks ?? []).flatMap((block) => {
    if (block.type !== 'paragraph' || !Array.isArray(block.text)) return [];
    return block.text.flatMap((part) =>
      typeof part === 'object' &&
      'type' in part &&
      part.type === 'button' &&
      'switch_inline_query_current_chat' in part.button
        ? [part.button.switch_inline_query_current_chat]
        : [],
    );
  });
}

describe('редактирование заголовка и описания', () => {
  let test: TestBot;
  let idea: Idea;

  beforeEach(() => {
    test = createTestBot();
    idea = test.ideas.create(1, { title: 'Было', description: 'Старое описание' });
  });

  afterEach(() => test.close());

  const stored = (): Idea => {
    const found = test.ideas.getByIdForOwner(idea.id, 1);
    assert.ok(found);
    return found;
  };

  const edit = (text: string, userId = 1) => sendMessage(test.bot, userId, text);

  it('Изменение заголовка', async () => {
    test.ideas.updateStatus(idea.id, 1, 'deferred');
    const reminder = test.reminders.setForIdea(idea.id, 1, '2030-01-01T10:00:00.000Z');

    await edit(`${BOT} #${idea.id} заголовок: Стало`);

    assert.equal(stored().title, 'Стало');
    assert.equal(stored().description, 'Старое описание');
    assert.equal(stored().status, 'deferred');
    assert.deepEqual(test.reminders.getForIdea(idea.id, 1), reminder);
    const sent = lastSent(test.api);
    assert.deepEqual(sent.payload.rich_message, cardMessage(stored(), { reminder }));
    assert.deepEqual(sent.payload.reply_markup, cardKeyboard(stored()));
  });

  it('Изменение описания', async () => {
    await edit(`${BOT} #${idea.id} описание: Первая строка\n\nВторая строка`);

    assert.equal(stored().description, 'Первая строка\n\nВторая строка');
    assert.equal(stored().title, 'Было');
    assert.equal(lastSentText(test.api), cardText(stored()));
  });

  it('Добавление описания', async () => {
    const empty = test.ideas.create(1, { title: 'Без подробностей' });

    await clickButton(test.bot, 1, `open:${empty.id}`);
    const card = test.api.lastCall('editMessageText')?.payload.rich_message as InputRichMessage;
    const [, descriptionQuery] = pencilQueries(card);

    // Так же, как клиент: имя бота, вставленный кнопкой текст и дописанное человеком.
    await edit(`${BOT} ${descriptionQuery}Появилось`);

    assert.equal(test.ideas.getByIdForOwner(empty.id, 1)?.description, 'Появилось');
  });

  it('Имя бота стёрто, пометка на месте', async () => {
    await edit(`#${idea.id} заголовок: Стало`);

    assert.equal(stored().title, 'Стало');
  });

  it('Пометка стёрта', async () => {
    await edit(`${BOT} Стало`);

    assert.deepEqual(stored(), idea);
    assert.equal(lastSentText(test.api), texts.EDIT_NO_MARKER_TEXT);
  });

  it('Пустой текст', async () => {
    for (const field of ['заголовок', 'описание']) {
      await edit(`${BOT} #${idea.id} ${field}:   `);

      assert.deepEqual(stored(), idea, field);
      assert.equal(lastSentText(test.api), texts.EDIT_EMPTY_TEXT, field);
    }
  });

  it('Слишком длинный текст', async () => {
    await edit(`${BOT} #${idea.id} заголовок: ${'т'.repeat(201)}`);
    await edit(`${BOT} #${idea.id} описание: ${'о'.repeat(3501)}`);

    assert.equal(stored().title, `${'т'.repeat(199)}…`);
    assert.equal(stored().description, `${'о'.repeat(3499)}…`);
  });

  it('Правка чужой идеи', async () => {
    const foreign = test.ideas.create(2, { title: 'Чужая' });

    for (const id of [foreign.id, 999]) {
      await edit(`${BOT} #${id} заголовок: Моя`);
      assert.equal(lastSentText(test.api), texts.IDEA_NOT_FOUND_TEXT);
    }

    assert.deepEqual(test.ideas.getByIdForOwner(foreign.id, 2), foreign);

    // Неудачная правка не трогает незаконченный ввод.
    await edit('/add');
    await edit(`${BOT} #${foreign.id} заголовок: Моя`);
    await edit('Новая идея');
    assert.equal(lastSentText(test.api), texts.addDescriptionPrompt('Новая идея'));

    await clickButton(test.bot, 1, `remind:${idea.id}`);
    await edit(`${BOT} #999 заголовок: Моя`);
    await edit('30м');
    assert.ok(test.reminders.getForIdea(idea.id, 1));
  });

  it('Правка во время другого ввода', async () => {
    await edit('/add');
    await edit(`${BOT} #${idea.id} заголовок: Во время ввода`);
    await edit('продолжение');

    assert.equal(stored().title, 'Во время ввода');
    assert.equal(lastSentText(test.api), texts.UNKNOWN_INPUT_TEXT);

    await clickButton(test.bot, 1, `remind:${idea.id}`);
    await edit(`${BOT} #${idea.id} заголовок: Во время срока`);
    await edit('30м');

    assert.equal(stored().title, 'Во время срока');
    assert.equal(lastSentText(test.api), texts.UNKNOWN_INPUT_TEXT);
    assert.equal(test.reminders.getForIdea(idea.id, 1), null);
  });

  it('Правка при ограниченном доступе', async () => {
    test.accessRepo.setAccess(1, 'restricted', DEFAULT_ADMIN_ID);

    await edit(`${BOT} #${idea.id} заголовок: Стало`);

    assert.deepEqual(stored(), idea);
    assert.equal(lastSentText(test.api), texts.ACCESS_RESTRICTED_TEXT);
  });

  it('Карточка при ограниченном доступе', async () => {
    const empty = test.ideas.create(1, { title: 'Без подробностей' });
    test.accessRepo.setAccess(1, 'restricted', DEFAULT_ADMIN_ID);

    await clickButton(test.bot, 1, `open:${empty.id}`);

    const payload = test.api.lastCall('editMessageText')?.payload;
    assert.ok(payload);
    assert.deepEqual(pencilQueries(payload.rich_message as InputRichMessage), []);
    assert.equal(messageText(payload), `#${empty.id} · 🆕 Новая\nБез подробностей`);
  });
});
