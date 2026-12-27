import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import {
  REMIND_BUTTON_TEXT,
  REMIND_EDIT_BUTTON_TEXT,
  cardKeyboard,
  formatCard,
  formatReminderNotification,
  formatReminderTime,
  type InlineKeyboardMarkup,
} from '../src/bot/views.ts';
import {
  startReminderScheduler,
  type ReminderScheduler,
} from '../src/services/reminders.ts';
import { clickButton, createTestBot, sendMessage, sentTexts } from './helpers.ts';

function makeClock(initialIso: string) {
  let current = new Date(initialIso);
  return {
    now: () => new Date(current),
    set(iso: string) {
      current = new Date(iso);
    },
    advanceMinutes(minutes: number) {
      current = new Date(current.getTime() + minutes * 60_000);
    },
  };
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

function reminderButtonOf(payload: Record<string, unknown> | undefined) {
  const keyboard = payload?.reply_markup as InlineKeyboardMarkup;
  return keyboard.inline_keyboard.at(-1)?.[0];
}

describe('напоминания на файловой БД через перезапуск бота', () => {
  it('переживают перезапуск: доставка в срок, доставка просроченного после простоя и повторная установка из карточки', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idea-bot-reminder-int-'));
    const dbPath = join(dir, 'ideas.db');
    const ownerId = 1;
    const clock = makeClock('2026-03-01T10:00:00.000Z');
    let ideaId = 0;

    try {
      // Первый запуск: создаём идею и ставим напоминание через карточку.
      const first = createTestBot({ dbPath, allowedUserIds: [ownerId], now: clock.now });
      try {
        await sendMessage(first.bot, ownerId, '/add');
        await sendMessage(first.bot, ownerId, 'Позвонить врачу');
        await sendMessage(first.bot, ownerId, 'Записаться на приём');
        const created = first.ideas.listByOwner(ownerId);
        assert.equal(created.length, 1);
        ideaId = created[0].id;

        first.api.clear();
        await clickButton(first.bot, ownerId, `remind:${ideaId}`, { messageId: 10 });
        await sendMessage(first.bot, ownerId, '1ч');

        const reminder = first.reminders.getForIdea(ideaId, ownerId);
        assert.ok(reminder, 'напоминание должно сохраниться в файловой БД');
        assert.equal(reminder.remindAt, '2026-03-01T11:00:00.000Z');
        assert.ok(
          sentTexts(first.api).some((text) => text.startsWith('✅ Напоминание установлено')),
        );
      } finally {
        first.close();
      }

      // Второй запуск: бот перезапустился раньше срока; напоминание на месте.
      clock.set('2026-03-01T10:59:00.000Z');
      const second = createTestBot({ dbPath, allowedUserIds: [ownerId], now: clock.now });
      let scheduler: ReminderScheduler | undefined;
      try {
        const stored = second.reminders.getForIdea(ideaId, ownerId);
        assert.equal(stored?.remindAt, '2026-03-01T11:00:00.000Z');

        second.api.clear();
        scheduler = startReminderScheduler(second.bot, second.reminders, {
          intervalMs: 10,
          now: clock.now,
        });

        await new Promise((resolve) => setTimeout(resolve, 30));
        assert.equal(second.api.callsOf('sendMessage').length, 0, 'до срока слать нельзя');

        clock.set('2026-03-01T11:00:00.000Z');
        await waitFor(
          () =>
            second.api.callsOf('sendMessage').length === 1 &&
            second.reminders.getForIdea(ideaId, ownerId) === null,
        );

        const delivered = second.api.callsOf('sendMessage')[0];
        const idea = second.ideas.getByIdForOwner(ideaId, ownerId);
        assert.ok(idea);
        assert.equal(delivered.payload.chat_id, ownerId);
        assert.equal(delivered.payload.text, formatReminderNotification(idea));
        assert.equal(
          delivered.payload.text,
          '⏰ Напоминание!\n\n#1 · 🆕 Новая\nПозвонить врачу\n\nЗаписаться на приём',
        );
        assert.deepEqual(delivered.payload.reply_markup, cardKeyboard(idea));
        assert.equal(reminderButtonOf(delivered.payload)?.text, REMIND_BUTTON_TEXT);
        assert.equal(reminderButtonOf(delivered.payload)?.callback_data, `remind:${ideaId}`);
      } finally {
        scheduler?.stop();
        second.close();
      }

      // Третий запуск: напоминание, срок которого прошёл, пока бот был выключен,
      // доставляется сразу при старте; затем из доставленной карточки ставим новое.
      clock.set('2026-03-01T11:30:00.000Z');
      const third = createTestBot({ dbPath, allowedUserIds: [ownerId], now: clock.now });
      let overdueScheduler: ReminderScheduler | undefined;
      try {
        await clickButton(third.bot, ownerId, `remind:${ideaId}`, { messageId: 10 });
        await sendMessage(third.bot, ownerId, '2ч');
        assert.equal(
          third.reminders.getForIdea(ideaId, ownerId)?.remindAt,
          '2026-03-01T13:30:00.000Z',
        );
      } finally {
        third.close();
      }

      // Бот лежал два часа: срок 13:30 уже прошёл, при старте в 15:45 напоминание уходит сразу.
      clock.set('2026-03-01T15:45:00.000Z');
      const fourth = createTestBot({ dbPath, allowedUserIds: [ownerId], now: clock.now });
      try {
        fourth.api.clear();
        overdueScheduler = startReminderScheduler(fourth.bot, fourth.reminders, {
          intervalMs: 60_000,
          now: clock.now,
        });
        await waitFor(
          () =>
            fourth.api.callsOf('sendMessage').length === 1 &&
            fourth.reminders.getForIdea(ideaId, ownerId) === null,
        );

        const delivered = fourth.api.callsOf('sendMessage')[0];
        const idea = fourth.ideas.getByIdForOwner(ideaId, ownerId);
        assert.ok(idea);
        assert.equal(delivered.payload.chat_id, ownerId);
        assert.equal(delivered.payload.text, formatReminderNotification(idea));
        assert.deepEqual(delivered.payload.reply_markup, cardKeyboard(idea));
        assert.equal(reminderButtonOf(delivered.payload)?.callback_data, `remind:${ideaId}`);
        overdueScheduler.stop();
        overdueScheduler = undefined;

        // Повторная установка из доставленной карточки: снова «⏰ Напомнить», ставим 30 минут.
        fourth.api.clear();
        await clickButton(fourth.bot, ownerId, `remind:${ideaId}`, { messageId: 20 });
        await sendMessage(fourth.bot, ownerId, '30м');

        const reSet = fourth.reminders.getForIdea(ideaId, ownerId);
        assert.ok(reSet, 'напоминание должно установиться заново');
        assert.equal(reSet.remindAt, '2026-03-01T16:15:00.000Z');
        assert.ok(
          sentTexts(fourth.api).some(
            (text) => text === `✅ Напоминание установлено на ${formatReminderTime(reSet.remindAt)}.`,
          ),
        );
        assert.equal(fourth.api.lastCall('sendMessage')?.payload.text, formatCard(idea, reSet));
        assert.equal(
          reminderButtonOf(fourth.api.lastCall('sendMessage')?.payload)?.text,
          REMIND_EDIT_BUTTON_TEXT,
        );

        // И оно тоже доставляется в новый срок после очередного перезапуска.
        clock.set('2026-03-01T16:15:00.000Z');
        const fifth = createTestBot({ dbPath, allowedUserIds: [ownerId], now: clock.now });
        let fifthScheduler: ReminderScheduler | undefined;
        try {
          fifth.api.clear();
          fifthScheduler = startReminderScheduler(fifth.bot, fifth.reminders, {
            intervalMs: 10,
            now: clock.now,
          });
          await waitFor(
            () =>
              fifth.api.callsOf('sendMessage').length === 1 &&
              fifth.reminders.getForIdea(ideaId, ownerId) === null,
          );
          assert.equal(
            fifth.api.callsOf('sendMessage')[0].payload.text,
            formatReminderNotification(idea),
          );
        } finally {
          fifthScheduler?.stop();
          fifth.close();
        }
      } finally {
        overdueScheduler?.stop();
        fourth.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
