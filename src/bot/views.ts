import type { Idea } from '../db/ideas.ts';
import type { Reminder } from '../db/reminders.ts';
import { STATUS_LIST, getStatus, statusLabel } from '../domain/status.ts';

export interface InlineKeyboardButton {
  text: string;
  callback_data: string;
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

export const LIST_LIMIT = 20;
export const TITLE_BUTTON_MAX_LENGTH = 40;
export const ADD_SKIP_CALLBACK = 'add:skip';
export const REMIND_BUTTON_TEXT = '⏰ Напомнить';
export const REMIND_EDIT_BUTTON_TEXT = '⏰ Изменить напоминание';
export const REMINDER_NOTIFICATION_HEADER = '⏰ Напоминание!';

export function openIdeaCallback(ideaId: number): string {
  return `open:${ideaId}`;
}

export function setStatusCallback(ideaId: number, status: string): string {
  return `status:${ideaId}:${status}`;
}

export function remindIdeaCallback(ideaId: number): string {
  return `remind:${ideaId}`;
}

/**
 * Обрезает текст до maxLength символов (по код-поинтам), добавляя «…» в конце.
 */
export function truncateText(text: string, maxLength: number): string {
  if (maxLength <= 0) return '';
  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;
  return `${chars.slice(0, maxLength - 1).join('')}…`;
}

/**
 * Форматирует момент напоминания в локальном времени сервера: «ДД.ММ.ГГГГ, ЧЧ:ММ».
 */
export function formatReminderTime(remindAtIso: string): string {
  const date = new Date(remindAtIso);
  if (Number.isNaN(date.getTime())) return remindAtIso;
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}, ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatCard(idea: Idea, reminder?: Reminder | null): string {
  const header = `#${idea.id} · ${statusLabel(idea.status)}`;
  const lines = [header, idea.title];
  if (idea.description.trim() !== '') {
    lines.push('', idea.description);
  }
  if (reminder !== undefined && reminder !== null) {
    lines.push('', `⏰ Напоминание: ${formatReminderTime(reminder.remindAt)}`);
  }
  return lines.join('\n');
}

/**
 * Текст уведомления, которое приходит в срок: шапка и карточка идеи
 * (без строки напоминания — оно уже сработало и удаляется).
 */
export function formatReminderNotification(idea: Idea): string {
  return `${REMINDER_NOTIFICATION_HEADER}\n\n${formatCard(idea)}`;
}

/**
 * Inline-клавиатура карточки: статусы, кроме текущего, по две в ряд,
 * и отдельным рядом кнопка напоминания.
 */
export function cardKeyboard(idea: Idea, reminder?: Reminder | null): InlineKeyboardMarkup {
  const buttons: InlineKeyboardButton[] = STATUS_LIST.filter(
    (meta) => meta.code !== idea.status,
  ).map((meta) => ({
    text: `${meta.emoji} ${meta.label}`,
    callback_data: setStatusCallback(idea.id, meta.code),
  }));

  const rows: InlineKeyboardButton[][] = [];
  for (let i = 0; i < buttons.length; i += 2) {
    rows.push(buttons.slice(i, i + 2));
  }

  rows.push([
    {
      text: reminder !== undefined && reminder !== null ? REMIND_EDIT_BUTTON_TEXT : REMIND_BUTTON_TEXT,
      callback_data: remindIdeaCallback(idea.id),
    },
  ]);

  return { inline_keyboard: rows };
}

export function listMessageText(count: number): string {
  return `Ваши идеи (${count})`;
}

/**
 * Inline-клавиатура списка идей: не более LIST_LIMIT кнопок, по одной идее в ряд.
 */
export function listKeyboard(ideas: readonly Idea[]): InlineKeyboardMarkup {
  return {
    inline_keyboard: ideas.slice(0, LIST_LIMIT).map((idea) => [
      {
        text: `${getStatus(idea.status).emoji} ${truncateText(idea.title, TITLE_BUTTON_MAX_LENGTH)}`,
        callback_data: openIdeaCallback(idea.id),
      },
    ]),
  };
}

export function skipKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: 'Пропустить', callback_data: ADD_SKIP_CALLBACK }]],
  };
}
