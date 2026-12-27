import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ADD_SKIP_CALLBACK,
  LIST_LIMIT,
  TITLE_BUTTON_MAX_LENGTH,
  cardKeyboard,
  formatCard,
  listKeyboard,
  listMessageText,
  openIdeaCallback,
  setStatusCallback,
  skipKeyboard,
  truncateText,
} from '../src/bot/views.ts';
import type { Idea } from '../src/db/ideas.ts';
import { STATUS_CODES, STATUS_LIST, type StatusCode } from '../src/domain/status.ts';

function makeIdea(overrides: Partial<Idea> = {}): Idea {
  return {
    id: 1,
    ownerId: 1,
    title: 'Бот для идей',
    description: '',
    status: 'new',
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('formatCard', () => {
  it('показывает номер, статус, заголовок и описание', () => {
    const idea = makeIdea({ id: 12, title: 'Бот для идей', description: 'MVP на Node.js' });
    assert.equal(formatCard(idea), '#12 · 🆕 Новая\nБот для идей\n\nMVP на Node.js');
  });

  it('не выводит пустой блок описания, если описания нет', () => {
    const idea = makeIdea({ id: 1, status: 'in_progress', title: 'Бот для идей' });
    assert.equal(formatCard(idea), '#1 · 🔨 В работе\nБот для идей');
  });

  it('считает описание из одних пробелов отсутствующим', () => {
    const idea = makeIdea({ description: '   \n  ' });
    assert.equal(formatCard(idea), '#1 · 🆕 Новая\nБот для идей');
  });
});

describe('cardKeyboard', () => {
  it('содержит кнопки всех статусов, кроме текущего, с подписями статусов', () => {
    const idea = makeIdea({ id: 5, status: 'in_progress' });
    const buttons = cardKeyboard(idea).inline_keyboard.flat();

    assert.equal(buttons.length, 4);
    assert.ok(
      buttons.every((button) => button.callback_data !== setStatusCallback(5, 'in_progress')),
    );
    assert.ok(buttons.every((button) => !button.text.includes('В работе')));

    const expectedLabels = STATUS_LIST.filter((meta) => meta.code !== 'in_progress').map(
      (meta) => `${meta.emoji} ${meta.label}`,
    );
    assert.deepEqual(
      buttons.map((button) => button.text),
      expectedLabels,
    );
    assert.deepEqual(
      buttons.map((button) => button.callback_data),
      ['status:5:new', 'status:5:done', 'status:5:deferred', 'status:5:dropped'],
    );
  });

  it('раскладывает кнопки по две в ряд', () => {
    const keyboard = cardKeyboard(makeIdea({ id: 5, status: 'new' }));
    assert.deepEqual(
      keyboard.inline_keyboard.map((row) => row.length),
      [2, 2],
    );
  });

  it('для любого статуса скрывает кнопку именно текущего статуса', () => {
    for (const status of STATUS_CODES) {
      const buttons = cardKeyboard(makeIdea({ id: 7, status })).inline_keyboard.flat();
      assert.equal(buttons.length, STATUS_CODES.length - 1, status);
      assert.ok(
        buttons.every((button) => button.callback_data !== setStatusCallback(7, status)),
        status,
      );
    }
  });
});

describe('listKeyboard', () => {
  it('показывает не более 20 идей, по одной кнопке в ряд', () => {
    const ideas = Array.from({ length: 25 }, (_, index) =>
      makeIdea({ id: index + 1, title: `Идея ${index + 1}` }),
    );

    const keyboard = listKeyboard(ideas);

    assert.equal(keyboard.inline_keyboard.length, LIST_LIMIT);
    assert.ok(keyboard.inline_keyboard.every((row) => row.length === 1));
    assert.deepEqual(keyboard.inline_keyboard[0][0], {
      text: '🆕 Идея 1',
      callback_data: openIdeaCallback(1),
    });
    assert.equal(keyboard.inline_keyboard[19][0].callback_data, openIdeaCallback(20));
  });

  it('использует эмодзи статуса и обрезает длинный заголовок', () => {
    const longTitle = 'Очень длинный заголовок идеи, который не помещается в кнопку целиком';
    const [button] = listKeyboard([makeIdea({ status: 'done', title: longTitle })]).inline_keyboard[0];

    assert.equal(button.text, `✅ ${longTitle.slice(0, TITLE_BUTTON_MAX_LENGTH - 1)}…`);
    assert.equal(Array.from(button.text.replace('✅ ', '')).length, TITLE_BUTTON_MAX_LENGTH);
    assert.equal(button.callback_data, 'open:1');
  });

  it('не трогает короткий заголовок', () => {
    const [button] = listKeyboard([makeIdea({ status: 'deferred', title: 'Короткая' })]).inline_keyboard[0];
    assert.equal(button.text, '⏸ Короткая');
  });
});

describe('truncateText', () => {
  it('возвращает короткий текст без изменений', () => {
    assert.equal(truncateText('Идея', 10), 'Идея');
    assert.equal(truncateText('Ровно10Сим', 10), 'Ровно10Сим');
  });

  it('обрезает длинный текст и добавляет многоточие', () => {
    assert.equal(truncateText('abcdef', 4), 'abc…');
    assert.equal(truncateText('abcdef', 1), '…');
    assert.equal(truncateText('abcdef', 0), '');
  });

  it('считает символы по код-поинтам, не ломая эмодзи', () => {
    assert.equal(truncateText('😀😀😀', 2), '😀…');
  });
});

describe('прочие представления', () => {
  it('формирует заголовок списка', () => {
    assert.equal(listMessageText(3), 'Ваши идеи (3)');
  });

  it('формирует клавиатуру пропуска описания', () => {
    assert.deepEqual(skipKeyboard(), {
      inline_keyboard: [[{ text: 'Пропустить', callback_data: ADD_SKIP_CALLBACK }]],
    });
    assert.equal(ADD_SKIP_CALLBACK, 'add:skip');
  });

  it('формирует callback_data для открытия идеи и смены статуса', () => {
    assert.equal(openIdeaCallback(12), 'open:12');
    assert.equal(setStatusCallback(12, 'done'), 'status:12:done');
    for (const status of STATUS_CODES as readonly StatusCode[]) {
      assert.ok(Buffer.byteLength(setStatusCallback(999_999, status)) <= 64, status);
    }
  });
});
