import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ADD_SKIP_CALLBACK,
  LIST_LIMIT,
  REMINDER_NOTIFICATION_HEADER,
  REMIND_BUTTON_TEXT,
  REMIND_EDIT_BUTTON_TEXT,
  TITLE_BUTTON_MAX_LENGTH,
  cardKeyboard,
  formatCard,
  formatReminderNotification,
  formatReminderTime,
  listKeyboard,
  listMessageText,
  openIdeaCallback,
  remindIdeaCallback,
  setStatusCallback,
  skipKeyboard,
  truncateText,
} from '../src/bot/views.ts';
import type { Idea } from '../src/db/ideas.ts';
import type { Reminder } from '../src/db/reminders.ts';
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

  it('показывает строку напоминания под описанием', () => {
    const idea = makeIdea({ description: 'MVP на Node.js' });
    const reminder = makeReminder(idea.id);

    assert.equal(
      formatCard(idea, reminder),
      '#1 · 🆕 Новая\nБот для идей\n\nMVP на Node.js\n\n⏰ Напоминание: 01.03.2026, 18:30',
    );
  });

  it('показывает строку напоминания и без описания', () => {
    const idea = makeIdea({ title: 'Без описания' });
    assert.equal(
      formatCard(idea, makeReminder(idea.id)),
      '#1 · 🆕 Новая\nБез описания\n\n⏰ Напоминание: 01.03.2026, 18:30',
    );
  });

  it('не показывает строку напоминания при null или undefined', () => {
    const idea = makeIdea();
    assert.equal(formatCard(idea, null), formatCard(idea));
    assert.equal(formatCard(idea, undefined), formatCard(idea));
  });
});

describe('formatReminderNotification', () => {
  it('содержит шапку напоминания и карточку идеи с актуальным статусом', () => {
    const idea = makeIdea({ id: 7, status: 'done', title: 'Готовая идея', description: 'Описание' });

    const text = formatReminderNotification(idea);

    assert.equal(text, `${REMINDER_NOTIFICATION_HEADER}\n\n${formatCard(idea)}`);
    assert.equal(text, '⏰ Напоминание!\n\n#7 · ✅ Реализована\nГотовая идея\n\nОписание');
    assert.ok(!text.includes('⏰ Напоминание:'));
  });
});

describe('cardKeyboard', () => {
  it('содержит кнопки всех статусов, кроме текущего, с подписями статусов', () => {
    const idea = makeIdea({ id: 5, status: 'in_progress' });
    const buttons = cardKeyboard(idea).inline_keyboard.flat();
    const statusButtons = buttons.filter((button) => button.callback_data.startsWith('status:'));

    assert.equal(statusButtons.length, 4);
    assert.ok(
      statusButtons.every((button) => button.callback_data !== setStatusCallback(5, 'in_progress')),
    );
    assert.ok(statusButtons.every((button) => !button.text.includes('В работе')));

    const expectedLabels = STATUS_LIST.filter((meta) => meta.code !== 'in_progress').map(
      (meta) => `${meta.emoji} ${meta.label}`,
    );
    assert.deepEqual(
      statusButtons.map((button) => button.text),
      expectedLabels,
    );
    assert.deepEqual(
      statusButtons.map((button) => button.callback_data),
      ['status:5:new', 'status:5:done', 'status:5:deferred', 'status:5:dropped'],
    );
  });

  it('раскладывает кнопки статусов по две в ряд и добавляет кнопку напоминания отдельным рядом', () => {
    const keyboard = cardKeyboard(makeIdea({ id: 5, status: 'new' }));
    assert.deepEqual(
      keyboard.inline_keyboard.map((row) => row.length),
      [2, 2, 1],
    );
    assert.deepEqual(keyboard.inline_keyboard[2], [
      { text: REMIND_BUTTON_TEXT, callback_data: 'remind:5' },
    ]);
  });

  it('без напоминания показывает кнопку «⏰ Напомнить»', () => {
    const buttons = cardKeyboard(makeIdea({ id: 5 })).inline_keyboard.flat();
    const remindButtons = buttons.filter((button) => button.callback_data.startsWith('remind:'));

    assert.deepEqual(remindButtons, [
      { text: REMIND_BUTTON_TEXT, callback_data: remindIdeaCallback(5) },
    ]);
    assert.equal(REMIND_BUTTON_TEXT, '⏰ Напомнить');
  });

  it('с активным напоминанием показывает кнопку «⏰ Изменить напоминание»', () => {
    const idea = makeIdea({ id: 5, status: 'done' });
    const buttons = cardKeyboard(idea, makeReminder(5)).inline_keyboard.flat();
    const remindButtons = buttons.filter((button) => button.callback_data.startsWith('remind:'));

    assert.deepEqual(remindButtons, [
      { text: REMIND_EDIT_BUTTON_TEXT, callback_data: remindIdeaCallback(5) },
    ]);
    assert.equal(REMIND_EDIT_BUTTON_TEXT, '⏰ Изменить напоминание');

    const statusButtons = buttons.filter((button) => button.callback_data.startsWith('status:'));
    assert.equal(statusButtons.length, STATUS_CODES.length - 1);
    assert.ok(statusButtons.every((button) => button.callback_data !== setStatusCallback(5, 'done')));
  });

  it('при null-напоминании ведёт себя как без напоминания', () => {
    const idea = makeIdea({ id: 5 });
    assert.deepEqual(cardKeyboard(idea, null), cardKeyboard(idea));
  });

  it('для любого статуса скрывает кнопку именно текущего статуса', () => {
    for (const status of STATUS_CODES) {
      const buttons = cardKeyboard(makeIdea({ id: 7, status })).inline_keyboard.flat();
      const statusButtons = buttons.filter((button) => button.callback_data.startsWith('status:'));
      assert.equal(statusButtons.length, STATUS_CODES.length - 1, status);
      assert.equal(buttons.length, STATUS_CODES.length, status);
      assert.ok(
        statusButtons.every((button) => button.callback_data !== setStatusCallback(7, status)),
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
