import type { Bot } from 'grammy';

import { cardKeyboard, formatReminderNotification } from '../bot/views.ts';
import type { ReminderRepository } from '../db/reminders.ts';

export const REMINDER_POLL_INTERVAL_MS = 15_000;

export interface DueRemindersResult {
  sent: number;
  failed: number;
}

type ReminderSender = Pick<Bot, 'api'>;

/**
 * Отправляет все напоминания со сроком не позже now.
 * Успешно отправленное напоминание удаляется (одноразовое); при ошибке остаётся
 * до следующей проверки. Возвращает число отправленных и неудавшихся напоминаний.
 */
export async function sendDueReminders(
  bot: ReminderSender,
  reminders: ReminderRepository,
  now: Date = new Date(),
): Promise<DueRemindersResult> {
  const due = reminders.listDue(now.toISOString());
  let sent = 0;
  let failed = 0;

  for (const { reminder, idea } of due) {
    try {
      await bot.api.sendMessage(reminder.ownerId, formatReminderNotification(idea), {
        reply_markup: cardKeyboard(idea),
      });
    } catch (error) {
      failed += 1;
      console.error(`Не удалось отправить напоминание по идее #${idea.id}:`, error);
      continue;
    }

    reminders.deleteIfUnchanged(reminder);
    sent += 1;
  }

  return { sent, failed };
}

export interface ReminderSchedulerOptions {
  intervalMs?: number;
  now?: () => Date;
  onError?: (error: unknown) => void;
}

export interface ReminderScheduler {
  stop(): void;
  checkNow(): Promise<DueRemindersResult>;
}

/**
 * Запускает периодическую проверку напоминаний: сразу при старте (доставляет
 * просроченные) и затем каждые intervalMs. Тики не накладываются друг на друга.
 */
export function startReminderScheduler(
  bot: ReminderSender,
  reminders: ReminderRepository,
  options: ReminderSchedulerOptions = {},
): ReminderScheduler {
  const intervalMs = options.intervalMs ?? REMINDER_POLL_INTERVAL_MS;
  const now = options.now ?? (() => new Date());
  const onError =
    options.onError ??
    ((error: unknown) => {
      console.error('Ошибка проверки напоминаний:', error);
    });

  let running = false;
  let stopped = false;

  const checkNow = async (): Promise<DueRemindersResult> => {
    if (running || stopped) return { sent: 0, failed: 0 };
    running = true;
    try {
      return await sendDueReminders(bot, reminders, now());
    } finally {
      running = false;
    }
  };

  const tick = (): void => {
    void checkNow().catch(onError);
  };

  const timer = setInterval(tick, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();
  tick();

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
    checkNow,
  };
}
