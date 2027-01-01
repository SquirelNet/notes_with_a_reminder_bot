import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  REMIND_BUTTON_TEXT,
  cardKeyboard,
  formatReminderNotification,
  type InlineKeyboardMarkup,
} from '../src/bot/views.ts';
import {
  sendDueReminders,
  startReminderScheduler,
  type ReminderScheduler,
} from '../src/services/reminders.ts';
import { createTestBot } from './helpers.ts';

const START_ISO = '2026-03-01T10:00:00.000Z';

function setup(initialIso = START_ISO) {
  let current = new Date(initialIso);
  const now = () => new Date(current);
  const test = createTestBot({ users: [1, 2], now });
  return { test, now };
}

async function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error('Не дождались выполнения условия');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('sendDueReminders', () => {
  it('не отправляет напоминание раньше срока и не удаляет его', async () => {
    const { test } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      test.reminders.setForIdea(idea.id, 1, '2026-03-01T12:00:00.000Z');
      test.api.clear();

      const result = await sendDueReminders(
        test.bot,
        test.reminders,
        new Date('2026-03-01T11:59:59.999Z'),
      );

      assert.deepEqual(result, { sent: 0, failed: 0 });
      assert.equal(test.api.callsOf('sendMessage').length, 0);
      assert.equal(
        test.reminders.getForIdea(idea.id, 1)?.remindAt,
        '2026-03-01T12:00:00.000Z',
      );
    } finally {
      test.close();
    }
  });

  it('Срабатывание напоминания', async () => {
    const { test } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея', description: 'Описание' });
      test.ideas.updateStatus(idea.id, 1, 'in_progress');
      const updated = test.ideas.getByIdForOwner(idea.id, 1);
      assert.ok(updated);
      test.reminders.setForIdea(idea.id, 1, '2026-03-01T12:00:00.000Z');
      test.api.clear();

      const result = await sendDueReminders(
        test.bot,
        test.reminders,
        new Date('2026-03-01T12:00:00.000Z'),
      );

      assert.deepEqual(result, { sent: 1, failed: 0 });
      const send = test.api.lastCall('sendMessage');
      assert.ok(send);
      assert.equal(send.payload.chat_id, 1);
      assert.equal(
        send.payload.text,
        '⏰ Напоминание!\n\n#1 · 🔨 В работе\nИдея\n\nОписание',
      );
      assert.equal(send.payload.text, formatReminderNotification(updated));
      assert.ok(!String(send.payload.text).includes('⏰ Напоминание:'));
      assert.deepEqual(send.payload.reply_markup, cardKeyboard(updated));

      const keyboard = send.payload.reply_markup as InlineKeyboardMarkup;
      const reminderButton = keyboard.inline_keyboard.at(-1)?.[0];
      assert.equal(reminderButton?.text, REMIND_BUTTON_TEXT);
      assert.equal(reminderButton?.callback_data, `remind:${idea.id}`);

      assert.equal(test.reminders.getForIdea(idea.id, 1), null);
      assert.deepEqual(test.reminders.listDue('2026-03-01T12:00:00.000Z'), []);
    } finally {
      test.close();
    }
  });

  it('Одноразовость напоминания', async () => {
    const { test } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      test.reminders.setForIdea(idea.id, 1, '2026-03-01T12:00:00.000Z');
      test.api.clear();

      const first = await sendDueReminders(
        test.bot,
        test.reminders,
        new Date('2026-03-01T12:00:00.000Z'),
      );
      assert.deepEqual(first, { sent: 1, failed: 0 });
      assert.equal(test.api.callsOf('sendMessage').length, 1);

      test.api.clear();
      const second = await sendDueReminders(
        test.bot,
        test.reminders,
        new Date('2026-03-01T12:05:00.000Z'),
      );
      assert.deepEqual(second, { sent: 0, failed: 0 });
      assert.equal(test.api.callsOf('sendMessage').length, 0);
    } finally {
      test.close();
    }
  });

  it('Смена статуса не отменяет напоминание', async () => {
    const { test } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      test.reminders.setForIdea(idea.id, 1, '2026-03-01T12:00:00.000Z');
      test.ideas.updateStatus(idea.id, 1, 'done');

      const result = await sendDueReminders(
        test.bot,
        test.reminders,
        new Date('2026-03-01T12:00:00.000Z'),
      );

      assert.deepEqual(result, { sent: 1, failed: 0 });
      assert.ok(String(test.api.lastCall('sendMessage')?.payload.text).includes('Реализована'));
    } finally {
      test.close();
    }
  });

  it('Владелец идеи без доступа', async () => {
    const { test } = setup();
    try {
      const idea = test.ideas.create(3, { title: 'Идея без доступа' });
      test.reminders.setForIdea(idea.id, 3, '2026-03-01T12:00:00.000Z');

      const result = await sendDueReminders(
        test.bot,
        test.reminders,
        new Date('2026-03-01T12:00:00.000Z'),
      );

      assert.deepEqual(result, { sent: 0, failed: 0 });
      assert.equal(test.api.callsOf('sendMessage').length, 0);
      assert.ok(test.reminders.getForIdea(idea.id, 3));
    } finally {
      test.close();
    }
  });

  it('Доступ вернулся после срока', async () => {
    const { test } = setup();
    try {
      const idea = test.ideas.create(3, { title: 'Идея' });
      test.reminders.setForIdea(idea.id, 3, '2026-03-01T12:00:00.000Z');
      await sendDueReminders(test.bot, test.reminders, new Date('2026-03-01T12:00:00.000Z'));

      test.accessRepo.addUser(3);
      const result = await sendDueReminders(
        test.bot,
        test.reminders,
        new Date('2026-03-01T15:00:00.000Z'),
      );

      assert.deepEqual(result, { sent: 1, failed: 0 });
      assert.equal(test.api.lastCall('sendMessage')?.payload.chat_id, 3);
      assert.equal(test.reminders.getForIdea(idea.id, 3), null);
    } finally {
      test.close();
    }
  });

  it('доставляет просроченные напоминания и шлёт каждое только владельцу его идеи', async () => {
    const { test } = setup();
    try {
      const firstIdea = test.ideas.create(1, { title: 'Идея пользователя 1' });
      const secondIdea = test.ideas.create(2, { title: 'Идея пользователя 2' });
      test.reminders.setForIdea(firstIdea.id, 1, '2026-03-01T09:00:00.000Z');
      test.reminders.setForIdea(secondIdea.id, 2, '2026-03-01T09:30:00.000Z');
      test.api.clear();

      const result = await sendDueReminders(
        test.bot,
        test.reminders,
        new Date('2026-03-01T15:00:00.000Z'),
      );

      assert.deepEqual(result, { sent: 2, failed: 0 });
      const sends = test.api.callsOf('sendMessage');
      assert.equal(sends.length, 2);
      assert.deepEqual(
        sends.map((call) => call.payload.chat_id),
        [1, 2],
      );
      assert.ok(String(sends[0].payload.text).includes('Идея пользователя 1'));
      assert.ok(String(sends[0].payload.text).startsWith('⏰ Напоминание!'));
      assert.ok(String(sends[1].payload.text).includes('Идея пользователя 2'));
      assert.deepEqual(test.reminders.listDue('2026-03-01T15:00:00.000Z'), []);
    } finally {
      test.close();
    }
  });

  it('после переназначения старый срок не срабатывает, а новый срабатывает', async () => {
    const { test } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      test.reminders.setForIdea(idea.id, 1, '2026-03-01T11:00:00.000Z');
      test.reminders.setForIdea(idea.id, 1, '2026-03-01T13:00:00.000Z');
      test.api.clear();

      const atOldDue = await sendDueReminders(
        test.bot,
        test.reminders,
        new Date('2026-03-01T11:00:00.000Z'),
      );
      assert.deepEqual(atOldDue, { sent: 0, failed: 0 });
      assert.equal(test.api.callsOf('sendMessage').length, 0);
      assert.equal(
        test.reminders.getForIdea(idea.id, 1)?.remindAt,
        '2026-03-01T13:00:00.000Z',
      );

      const atNewDue = await sendDueReminders(
        test.bot,
        test.reminders,
        new Date('2026-03-01T13:00:00.000Z'),
      );
      assert.deepEqual(atNewDue, { sent: 1, failed: 0 });
      assert.equal(test.api.callsOf('sendMessage').length, 1);
      assert.equal(
        test.api.lastCall('sendMessage')?.payload.text,
        formatReminderNotification(idea),
      );
      assert.equal(test.reminders.getForIdea(idea.id, 1), null);
    } finally {
      test.close();
    }
  });

  it('при ошибке отправки сохраняет напоминание и повторяет отправку при следующей проверке', async () => {
    const { test } = setup();
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      test.reminders.setForIdea(idea.id, 1, '2026-03-01T12:00:00.000Z');
      test.api.setSendBehavior('fail');
      test.api.clear();

      const originalError = console.error;
      let first;
      console.error = () => {};
      try {
        first = await sendDueReminders(
          test.bot,
          test.reminders,
          new Date('2026-03-01T12:00:00.000Z'),
        );
      } finally {
        console.error = originalError;
      }

      assert.deepEqual(first, { sent: 0, failed: 1 });
      assert.equal(test.api.callsOf('sendMessage').length, 1);
      assert.ok(test.reminders.getForIdea(idea.id, 1));
      assert.equal(test.reminders.listDue('2026-03-01T12:00:00.000Z').length, 1);

      test.api.setSendBehavior('ok');
      test.api.clear();
      const second = await sendDueReminders(
        test.bot,
        test.reminders,
        new Date('2026-03-01T12:01:00.000Z'),
      );

      assert.deepEqual(second, { sent: 1, failed: 0 });
      assert.equal(test.api.callsOf('sendMessage').length, 1);
      assert.equal(
        test.api.lastCall('sendMessage')?.payload.text,
        formatReminderNotification(idea),
      );
      assert.equal(test.reminders.getForIdea(idea.id, 1), null);
    } finally {
      test.close();
    }
  });
});

describe('startReminderScheduler', () => {
  it('сразу доставляет просроченные, затем проверяет по интервалу, после stop не шлёт', async () => {
    const { test, now } = setup();
    let scheduler: ReminderScheduler | undefined;
    try {
      const first = test.ideas.create(1, { title: 'Первая' });
      test.reminders.setForIdea(first.id, 1, '2026-03-01T09:00:00.000Z');
      test.api.clear();

      scheduler = startReminderScheduler(test.bot, test.reminders, {
        intervalMs: 20,
        now,
      });

      await waitFor(
        () =>
          test.api.callsOf('sendMessage').length === 1 &&
          test.reminders.getForIdea(first.id, 1) === null,
      );
      assert.ok(String(test.api.callsOf('sendMessage')[0].payload.text).includes('Первая'));

      const second = test.ideas.create(1, { title: 'Вторая' });
      test.reminders.setForIdea(second.id, 1, '2026-03-01T10:00:00.000Z');
      await waitFor(
        () =>
          test.api.callsOf('sendMessage').length === 2 &&
          test.reminders.getForIdea(second.id, 1) === null,
      );
      assert.ok(String(test.api.callsOf('sendMessage')[1].payload.text).includes('Вторая'));

      scheduler.stop();
      scheduler.stop();
      const third = test.ideas.create(1, { title: 'Третья' });
      test.reminders.setForIdea(third.id, 1, '2026-03-01T10:00:00.000Z');
      await new Promise((resolve) => setTimeout(resolve, 80));
      assert.equal(test.api.callsOf('sendMessage').length, 2);
      assert.ok(test.reminders.getForIdea(third.id, 1));
    } finally {
      scheduler?.stop();
      test.close();
    }
  });

  it('не запускает параллельную проверку, пока предыдущая ещё выполняется', async () => {
    const { test, now } = setup();
    let scheduler: ReminderScheduler | undefined;
    try {
      const idea = test.ideas.create(1, { title: 'Идея' });
      test.reminders.setForIdea(idea.id, 1, '2026-03-01T09:00:00.000Z');
      test.api.clear();

      scheduler = startReminderScheduler(test.bot, test.reminders, {
        intervalMs: 60_000,
        now,
      });

      const concurrent = await scheduler.checkNow();
      assert.deepEqual(concurrent, { sent: 0, failed: 0 });

      await waitFor(
        () =>
          test.api.callsOf('sendMessage').length === 1 &&
          test.reminders.getForIdea(idea.id, 1) === null,
      );
      await new Promise((resolve) => setTimeout(resolve, 20));

      assert.equal(test.api.callsOf('sendMessage').length, 1);
      assert.equal(test.reminders.getForIdea(idea.id, 1), null);
    } finally {
      scheduler?.stop();
      test.close();
    }
  });
});
