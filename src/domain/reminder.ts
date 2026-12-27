export const MIN_REMINDER_MINUTES = 1;
export const MAX_REMINDER_DAYS = 365;
export const MAX_REMINDER_MINUTES = MAX_REMINDER_DAYS * 24 * 60;

const UNIT_MINUTES: Readonly<Record<string, number>> = {
  м: 1,
  m: 1,
  ч: 60,
  h: 60,
  д: 24 * 60,
  d: 24 * 60,
  н: 7 * 24 * 60,
  w: 7 * 24 * 60,
};

/**
 * Разбирает срок напоминания вида «число + единица»: 30м, 2ч, 3д, 1н
 * (латинские m/h/d/w тоже принимаются). Возвращает число минут или null,
 * если ввод некорректен или срок вне диапазона [1 минута; 365 дней].
 */
export function parseReminderDelay(input: string): number | null {
  const match = /^(\d+)\s*(м|ч|д|н|m|h|d|w)$/u.exec(input.trim().toLowerCase());
  if (match === null) return null;

  const amount = Number(match[1]);
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;

  const factor = UNIT_MINUTES[match[2]];
  const minutes = amount * factor;
  if (minutes < MIN_REMINDER_MINUTES || minutes > MAX_REMINDER_MINUTES) return null;
  return minutes;
}
