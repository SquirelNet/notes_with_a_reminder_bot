import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ADD_SKIP_CALLBACK,
  REMINDER_NOTIFICATION_HEADER,
  cardKeyboard,
  cardMessage,
  formatReminderTime,
  listMessageText,
  openIdeaCallback,
  remindIdeaCallback,
  reminderNotification,
  setStatusCallback,
  skipKeyboard,
  truncateText,
} from '../src/bot/views.ts';
import type { Idea } from '../src/db/ideas.ts';
import type { Reminder } from '../src/db/reminders.ts';
import { STATUS_CODES, type StatusCode } from '../src/domain/status.ts';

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

function makeReminder(ideaId = 1, remindAt = new Date(2026, 2, 1, 18, 30).toISOString()): Reminder {
  return {
    id: 1,
    ideaId,
    ownerId: 1,
    remindAt,
    createdAt: '2026-01-01T10:00:00.000Z',
  };
}

describe('formatReminderTime', () => {
  it('форматирует дату в локальном времени как ДД.ММ.ГГГГ, ЧЧ:ММ', () => {
    assert.equal(formatReminderTime(new Date(2026, 2, 1, 18, 30).toISOString()), '01.03.2026, 18:30');
  });

  it('дополняет день, месяц, часы и минуты нулями', () => {
    assert.equal(formatReminderTime(new Date(2026, 0, 5, 9, 5).toISOString()), '05.01.2026, 09:05');
    assert.equal(formatReminderTime(new Date(2026, 11, 31, 0, 0).toISOString()), '31.12.2026, 00:00');
  });
});

const pencil = (query: string) => ({
  type: 'button',
  button: { text: '✏️', switch_inline_query_current_chat: query },
});

const paragraph = (text: unknown) => ({ type: 'paragraph', text });

describe('cardMessage', () => {
  it('Карточка с описанием', () => {
    const idea = makeIdea({ id: 12, title: 'Бот для идей', description: 'MVP на Node.js' });

    assert.deepEqual(cardMessage(idea), {
      blocks: [
        paragraph('#12 · 🆕 Новая'),
        paragraph([
          'Бот для идей',
          ' ',
          pencil('#12 заголовок: Бот для идей'),
          '\n\n',
          'MVP на Node.js',
          ' ',
          pencil('#12 описание: MVP на Node.js'),
        ]),
      ],
    });
  });

  it('Карточка без описания', () => {
    for (const description of ['', '   \n  ']) {
      const card = cardMessage(makeIdea({ description }));

      assert.deepEqual(card.blocks?.[1], paragraph([
        'Бот для идей',
        ' ',
        pencil('#1 заголовок: Бот для идей'),
        '\n\n',
        'Без описания',
        ' ',
        pencil('#1 описание: '),
      ]));
    }
  });

  it('Карточка с активным напоминанием', () => {
    const idea = makeIdea();
    const card = cardMessage(idea, { reminder: makeReminder(idea.id) });

    assert.deepEqual(card.blocks?.[2], paragraph('⏰ Напоминание: 01.03.2026, 18:30'));
  });

  it('Карточка без напоминания', () => {
    const idea = makeIdea();

    assert.equal(cardMessage(idea, { reminder: null }).blocks?.length, 2);
    assert.deepEqual(cardMessage(idea, { reminder: null }), cardMessage(idea));
  });

  it('Карточка при ограниченном доступе', () => {
    assert.deepEqual(cardMessage(makeIdea(), { canEdit: false }).blocks?.[1], paragraph(['Бот для идей']));
    assert.deepEqual(
      cardMessage(makeIdea({ description: 'Текст' }), { canEdit: false }).blocks?.[1],
      paragraph(['Бот для идей', '\n\n', 'Текст']),
    );
  });
});

describe('reminderNotification', () => {
  it('Карточка в напоминании', () => {
    const idea = makeIdea({ id: 7, status: 'done', title: 'Готовая идея', description: 'Описание' });

    assert.deepEqual(reminderNotification(idea), {
      blocks: [paragraph(REMINDER_NOTIFICATION_HEADER), ...(cardMessage(idea).blocks ?? [])],
    });
  });
});

describe('cardKeyboard', () => {
  it('один ряд значков: статусы, кроме текущего, и напоминание', () => {
    assert.deepEqual(cardKeyboard(makeIdea({ id: 5, status: 'in_progress' })).inline_keyboard, [
      [
        { text: '🆕', callback_data: 'status:5:new' },
        { text: '✅', callback_data: 'status:5:done' },
        { text: '⏸', callback_data: 'status:5:deferred' },
        { text: '🗑', callback_data: 'status:5:dropped' },
        { text: '⏰', callback_data: 'remind:5' },
      ],
    ]);
  });

  it('Текущий статус не предлагается', () => {
    for (const status of STATUS_CODES) {
      const buttons = cardKeyboard(makeIdea({ id: 7, status })).inline_keyboard.flat();
      assert.equal(buttons.length, STATUS_CODES.length, status);
      assert.ok(
        buttons.every((button) => button.callback_data !== setStatusCallback(7, status)),
        status,
      );
    }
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

  it('формирует callback_data для открытия идеи, смены статуса и напоминания', () => {
    assert.equal(openIdeaCallback(12), 'open:12');
    assert.equal(setStatusCallback(12, 'done'), 'status:12:done');
    assert.equal(remindIdeaCallback(12), 'remind:12');
    for (const status of STATUS_CODES as readonly StatusCode[]) {
      assert.ok(Buffer.byteLength(setStatusCallback(999_999, status)) <= 64, status);
    }
    assert.ok(Buffer.byteLength(remindIdeaCallback(999_999)) <= 64);
  });
});
