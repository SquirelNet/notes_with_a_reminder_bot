import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ReminderFlow } from '../src/bot/reminder-flow.ts';
import {
  ADD_CANCELLED_TEXT,
  ADD_TITLE_PROMPT,
  IDEA_NOT_FOUND_TEXT,
  NOTHING_TO_CANCEL_TEXT,
  REMIND_CANCELLED_TEXT,
  REMIND_DELAY_INVALID,
  REMIND_DELAY_PROMPT,
  UNKNOWN_INPUT_TEXT,
  addDescriptionPrompt,
  reminderSetText,
  statusChangedText,
} from '../src/bot/texts.ts';
import {
  REMIND_EDIT_BUTTON_TEXT,
  cardKeyboard,
  formatCard,
  formatReminderTime,
  type InlineKeyboardMarkup,
} from '../src/bot/views.ts';
import {
  clickButton,
  createTestBot,
  lastCallbackAnswer,
  lastEditedText,
  lastSentText,
  sendMessage,
  sentTexts,
  sentLists,
} from './helpers.ts';

const START_ISO = '2026-03-01T10:00:00.000Z';

interface Clock {
  now: () => Date;
  advanceMinutes(minutes: number): void;
}

function makeClock(initialIso = START_ISO): Clock {
  let current = new Date(initialIso);
  return {
    now: () => new Date(current),
    advanceMinutes(minutes) {
      current = new Date(current.getTime() + minutes * 60_000);
    },
  };
}

function setup(initialIso = START_ISO) {
  const clock = makeClock(initialIso);
  const test = createTestBot({ users: [1, 2], now: clock.now });
  return { test, clock };
}

function plusMinutes(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() + minutes * 60_000).toISOString();
}

function reminderButton(payload: Record<string, unknown> | undefined) {
  const keyboard = payload?.reply_markup as InlineKeyboardMarkup;
  return keyboard.inline_keyboard.at(-1)?.[0];
}

describe('ReminderFlow', () => {
  it('хранит ожидание срока отдельно по пользователям и очищает его', () => {
    const flow = new ReminderFlow();

    assert.equal(flow.has(1), false);
    assert.equal(flow.get(1), undefined);

    flow.start(1, 5);
    flow.start(2, 6);
    assert.deepEqual(flow.get(1), { ideaId: 5 });
    assert.deepEqual(flow.get(2), { ideaId: 6 });
    assert.equal(flow.has(1), true);

    flow.start(1, 7);
    assert.deepEqual(flow.get(1), { ideaId: 7 });
    assert.deepEqual(flow.get(2), { ideaId: 6 });

    assert.equal(flow.clear(1), true);
    assert.equal(flow.get(1), undefined);
    assert.equal(flow.clear(1), false);
    assert.equal(flow.has(2), true);
  });
});

describe('кнопка «⏰ Напомнить» и приглашение ввести срок', () => {
  it('отвечает на нажатие, присылает приглашение и не меняет карточку', async () => {
    const { test } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      test.api.clear();

      await clickButton(test.bot, 1, `remind:${idea.id}`, { messageId: 50 });

      assert.equal(test.api.callsOf('answerCallbackQuery').length, 1);
      assert.equal(lastCallbackAnswer(test.api).text, undefined);
      assert.equal(lastSentText(test.api), REMIND_DELAY_PROMPT);
      assert.equal(test.api.callsOf('editMessageText').length, 0);
      assert.equal(test.reminders.getForIdea(idea.id, 1), null);
    } finally {
      test.close();
    }
  });
});

describe('установка срока напоминания', () => {
  it('сохраняет напоминание на 2 часа, подтверждает дату и присылает карточку с ним', async () => {
    const { test, clock } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея', description: 'Описание' });
      await clickButton(test.bot, 1, `remind:${idea.id}`, { messageId: 50 });
      test.api.clear();

      await sendMessage(test.bot, 1, '2ч');

      const expectedIso = plusMinutes(clock.now().toISOString(), 120);
      const reminder = test.reminders.getForIdea(idea.id, 1);
      assert.ok(reminder, 'напоминание должно быть сохранено');
      assert.equal(reminder.remindAt, expectedIso);
      assert.equal(reminder.ownerId, 1);
      assert.equal(reminder.ideaId, idea.id);

      const expectedDate = formatReminderTime(expectedIso);
      assert.match(expectedDate, /^\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}$/);

      assert.deepEqual(sentTexts(test.api), [
        reminderSetText(expectedDate),
        formatCard(idea, reminder),
      ]);
      assert.ok(lastSentText(test.api).includes(`⏰ Напоминание: ${expectedDate}`));

      const payload = test.api.lastCall('sendMessage')?.payload;
      assert.deepEqual(payload?.reply_markup, cardKeyboard(idea, reminder));
      assert.equal(reminderButton(payload)?.text, REMIND_EDIT_BUTTON_TEXT);
      assert.equal(reminderButton(payload)?.callback_data, `remind:${idea.id}`);
      assert.equal(test.api.callsOf('editMessageText').length, 0);
    } finally {
      test.close();
    }
  });

  it('принимает все единицы срока и считает срок от текущего времени', async () => {
    const { test, clock } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      const cases: Array<[string, number]> = [
        ['30м', 30],
        ['2ч', 120],
        ['3д', 3 * 24 * 60],
        ['1н', 7 * 24 * 60],
        ['45m', 45],
        ['2h', 120],
        ['3d', 3 * 24 * 60],
        ['2w', 2 * 7 * 24 * 60],
      ];

      for (const [input, minutes] of cases) {
        await clickButton(test.bot, 1, `remind:${idea.id}`, { messageId: 50 });
        await sendMessage(test.bot, 1, input);

        const reminder = test.reminders.getForIdea(idea.id, 1);
        assert.equal(reminder?.remindAt, plusMinutes(clock.now().toISOString(), minutes), input);

        clock.advanceMinutes(1);
      }
    } finally {
      test.close();
    }
  });

  it('отклоняет непонятный, нулевой и слишком большой срок и продолжает ждать ввод', async () => {
    const { test, clock } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      await clickButton(test.bot, 1, `remind:${idea.id}`, { messageId: 50 });

      for (const invalid of ['завтра', '0м', '366д', '1.5ч', '   ']) {
        test.api.clear();
        await sendMessage(test.bot, 1, invalid);

        assert.equal(lastSentText(test.api), REMIND_DELAY_INVALID, JSON.stringify(invalid));
        assert.equal(test.reminders.getForIdea(idea.id, 1), null, JSON.stringify(invalid));
      }

      test.api.clear();
      await sendMessage(test.bot, 1, '30м');

      assert.equal(
        test.reminders.getForIdea(idea.id, 1)?.remindAt,
        plusMinutes(clock.now().toISOString(), 30),
      );
      assert.equal(sentTexts(test.api)[0], reminderSetText(formatReminderTime(plusMinutes(clock.now().toISOString(), 30))));
    } finally {
      test.close();
    }
  });

  it('после установки срока следующие сообщения снова считаются неизвестным вводом', async () => {
    const { test } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      await clickButton(test.bot, 1, `remind:${idea.id}`, { messageId: 50 });
      await sendMessage(test.bot, 1, '30м');
      test.api.clear();

      await sendMessage(test.bot, 1, '2ч');

      assert.equal(lastSentText(test.api), UNKNOWN_INPUT_TEXT);
    } finally {
      test.close();
    }
  });
});

describe('отмена и сброс ввода срока', () => {
  it('/cancel отменяет установку напоминания и ничего не сохраняет', async () => {
    const { test } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      await clickButton(test.bot, 1, `remind:${idea.id}`, { messageId: 50 });
      test.api.clear();

      await sendMessage(test.bot, 1, '/cancel');

      assert.equal(lastSentText(test.api), REMIND_CANCELLED_TEXT);
      assert.equal(test.reminders.getForIdea(idea.id, 1), null);

      test.api.clear();
      await sendMessage(test.bot, 1, '30м');
      assert.equal(lastSentText(test.api), UNKNOWN_INPUT_TEXT);
      assert.equal(test.reminders.getForIdea(idea.id, 1), null);
    } finally {
      test.close();
    }
  });

  it('/cancel без активного ввода срока сообщает, что отменять нечего', async () => {
    const { test } = setup();
    try {
      await sendMessage(test.bot, 1, '/cancel');
      assert.equal(lastSentText(test.api), NOTHING_TO_CANCEL_TEXT);
    } finally {
      test.close();
    }
  });

  it('другая команда сбрасывает ожидание срока', async () => {
    const { test } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      await clickButton(test.bot, 1, `remind:${idea.id}`, { messageId: 50 });
      test.api.clear();

      await sendMessage(test.bot, 1, '/list');
      assert.ok(sentLists(test.api)[0]?.startsWith('<p>Ваши идеи (1)</p>'));

      test.api.clear();
      await sendMessage(test.bot, 1, '30м');
      assert.equal(lastSentText(test.api), UNKNOWN_INPUT_TEXT);
      assert.equal(test.reminders.getForIdea(idea.id, 1), null);
    } finally {
      test.close();
    }
  });

  it('неизвестная команда сбрасывает ожидание срока', async () => {
    const { test } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      await clickButton(test.bot, 1, `remind:${idea.id}`, { messageId: 50 });
      test.api.clear();

      await sendMessage(test.bot, 1, '/unknown');
      assert.equal(lastSentText(test.api), UNKNOWN_INPUT_TEXT);

      test.api.clear();
      await sendMessage(test.bot, 1, '30м');
      assert.equal(lastSentText(test.api), UNKNOWN_INPUT_TEXT);
      assert.equal(test.reminders.getForIdea(idea.id, 1), null);
    } finally {
      test.close();
    }
  });
});

describe('доступ к кнопке напоминания', () => {
  it('не запускает ввод срока для чужой идеи', async () => {
    const { test } = setup();
    try {
      const foreign = test.ideas.create(2, { title: 'Чужая идея' });
      test.api.clear();

      await clickButton(test.bot, 1, `remind:${foreign.id}`, { messageId: 60 });

      const answer = lastCallbackAnswer(test.api);
      assert.equal(answer.text, IDEA_NOT_FOUND_TEXT);
      assert.equal(answer.show_alert, true);
      assert.equal(test.api.callsOf('sendMessage').length, 0);
      assert.equal(test.api.callsOf('editMessageText').length, 0);
      assert.equal(test.reminders.getForIdea(foreign.id, 2), null);

      test.api.clear();
      await sendMessage(test.bot, 1, '30м');
      assert.equal(lastSentText(test.api), UNKNOWN_INPUT_TEXT);
    } finally {
      test.close();
    }
  });

  it('не запускает ввод срока для несуществующей идеи и битого идентификатора', async () => {
    const { test } = setup();
    try {
      for (const data of ['remind:99999', 'remind:abc', 'remind:', 'remind:-1']) {
        test.api.clear();
        await clickButton(test.bot, 1, data, { messageId: 61 });

        const answer = lastCallbackAnswer(test.api);
        assert.equal(answer.text, IDEA_NOT_FOUND_TEXT, data);
        assert.equal(answer.show_alert, true, data);
        assert.equal(test.api.callsOf('sendMessage').length, 0, data);
      }

      test.api.clear();
      await sendMessage(test.bot, 1, '30м');
      assert.equal(lastSentText(test.api), UNKNOWN_INPUT_TEXT);
    } finally {
      test.close();
    }
  });
});

describe('переназначение напоминания', () => {
  it('заменяет срок, показывает новую дату и отменяет старый срок', async () => {
    const { test, clock } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      await clickButton(test.bot, 1, `remind:${idea.id}`, { messageId: 50 });
      await sendMessage(test.bot, 1, '2ч');
      const oldDue = plusMinutes(clock.now().toISOString(), 120);

      clock.advanceMinutes(10);
      test.api.clear();
      await clickButton(test.bot, 1, `remind:${idea.id}`, { messageId: 50 });
      test.api.clear();
      await sendMessage(test.bot, 1, '3д');

      const expectedIso = plusMinutes(clock.now().toISOString(), 3 * 24 * 60);
      const reminder = test.reminders.getForIdea(idea.id, 1);
      assert.ok(reminder);
      assert.equal(reminder.remindAt, expectedIso);
      assert.notEqual(reminder.remindAt, oldDue);

      const expectedDate = formatReminderTime(expectedIso);
      assert.deepEqual(sentTexts(test.api), [
        reminderSetText(expectedDate),
        formatCard(idea, reminder),
      ]);
      assert.ok(lastSentText(test.api).includes(`⏰ Напоминание: ${expectedDate}`));
      assert.deepEqual(test.reminders.listDue(oldDue), []);
      assert.equal(test.reminders.listDue(expectedIso).length, 1);
    } finally {
      test.close();
    }
  });
});

describe('активное напоминание в карточке', () => {
  it('видно при открытии карточки и сохраняется после смены статуса', async () => {
    const { test, clock } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея', description: 'Описание' });
      await clickButton(test.bot, 1, `remind:${idea.id}`, { messageId: 50 });
      await sendMessage(test.bot, 1, '2ч');
      const reminder = test.reminders.getForIdea(idea.id, 1);
      assert.ok(reminder);
      const reminderDate = formatReminderTime(reminder.remindAt);

      test.api.clear();
      await clickButton(test.bot, 1, `open:${idea.id}`, { messageId: 70 });

      assert.equal(lastEditedText(test.api), formatCard(idea, reminder));
      assert.ok(lastEditedText(test.api).includes(`⏰ Напоминание: ${reminderDate}`));
      assert.deepEqual(
        test.api.lastCall('editMessageText')?.payload.reply_markup,
        cardKeyboard(idea, reminder),
      );
      assert.equal(reminderButton(test.api.lastCall('editMessageText')?.payload)?.text, REMIND_EDIT_BUTTON_TEXT);

      test.api.clear();
      await clickButton(test.bot, 1, `status:${idea.id}:in_progress`, { messageId: 70 });

      const updated = test.ideas.getByIdForOwner(idea.id, 1);
      assert.ok(updated);
      assert.equal(updated.status, 'in_progress');
      assert.equal(lastCallbackAnswer(test.api).text, statusChangedText('🔨 В работе'));
      assert.equal(
        lastEditedText(test.api),
        formatCard(idea, reminder).replace('🆕 Новая', '🔨 В работе'),
      );
      assert.ok(lastEditedText(test.api).includes(`⏰ Напоминание: ${reminderDate}`));
      assert.deepEqual(
        test.api.lastCall('editMessageText')?.payload.reply_markup,
        cardKeyboard(updated, reminder),
      );
      assert.equal(test.reminders.getForIdea(idea.id, 1)?.remindAt, reminder.remindAt);
      assert.equal(clock.now().toISOString(), START_ISO);
    } finally {
      test.close();
    }
  });

  it('у идеи без напоминания открывается карточка с кнопкой «⏰ Напомнить»', async () => {
    const { test } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      test.api.clear();

      await clickButton(test.bot, 1, `open:${idea.id}`, { messageId: 71 });

      assert.equal(lastEditedText(test.api), formatCard(idea));
      assert.ok(!lastEditedText(test.api).includes('⏰ Напоминание:'));
      assert.equal(reminderButton(test.api.lastCall('editMessageText')?.payload)?.text, '⏰ Напомнить');
    } finally {
      test.close();
    }
  });
});

describe('напоминание и ввод идеи не пересекаются', () => {
  it('кнопка напоминания во время /add отменяет ввод идеи', async () => {
    const { test, clock } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      await sendMessage(test.bot, 1, '/add');
      await sendMessage(test.bot, 1, 'Заголовок новой идеи');
      test.api.clear();

      await clickButton(test.bot, 1, `remind:${idea.id}`, { messageId: 50 });
      assert.equal(lastSentText(test.api), REMIND_DELAY_PROMPT);

      await sendMessage(test.bot, 1, '30м');
      assert.equal(
        test.reminders.getForIdea(idea.id, 1)?.remindAt,
        plusMinutes(clock.now().toISOString(), 30),
      );
      test.api.clear();

      await sendMessage(test.bot, 1, 'Описание, которое уже не нужно');

      assert.equal(lastSentText(test.api), UNKNOWN_INPUT_TEXT);
      assert.equal(test.ideas.listByOwner(1).length, 1);
    } finally {
      test.close();
    }
  });

  it('/add во время ожидания срока отменяет напоминание и принимает срок как заголовок идеи', async () => {
    const { test } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      await clickButton(test.bot, 1, `remind:${idea.id}`, { messageId: 50 });
      test.api.clear();

      await sendMessage(test.bot, 1, '/add');
      assert.equal(lastSentText(test.api), ADD_TITLE_PROMPT);

      test.api.clear();
      await sendMessage(test.bot, 1, '30м');
      assert.equal(lastSentText(test.api), addDescriptionPrompt('30м'));
      assert.equal(test.reminders.getForIdea(idea.id, 1), null);

      test.api.clear();
      await sendMessage(test.bot, 1, 'Описание новой идеи');

      const ideas = test.ideas.listByOwner(1);
      assert.equal(ideas.length, 2);
      assert.equal(ideas[0].title, '30м');
      assert.equal(ideas[0].description, 'Описание новой идеи');
      assert.equal(test.reminders.getForIdea(idea.id, 1), null);
      assert.equal(test.reminders.getForIdea(ideas[0].id, 1), null);
    } finally {
      test.close();
    }
  });

  it('/cancel во время ввода описания идеи отменяет именно добавление', async () => {
    const { test } = setup();
    try {
      await sendMessage(test.bot, 1, '/add');
      await sendMessage(test.bot, 1, 'Заголовок');
      test.api.clear();

      await sendMessage(test.bot, 1, '/cancel');

      assert.equal(lastSentText(test.api), ADD_CANCELLED_TEXT);
      assert.equal(test.ideas.listByOwner(1).length, 0);
    } finally {
      test.close();
    }
  });

});
