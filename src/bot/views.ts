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

/**
 * Пределы одной части списка. Telegram принимает до 65 536 байт разметки
 * и 32 768 символов текста, здесь взято с запасом.
 */
export const LIST_MAX_HTML_BYTES = 60_000;
export const LIST_MAX_TEXT_LENGTH = 30_000;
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

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** Строка списка: номер, метка статуса и название — кнопка в виде ссылки. */
function listLine(idea: Idea, number: number): { html: string; textLength: number } {
  const prefix = `${number}. ${getStatus(idea.status).emoji} `;
  const title = idea.title.replace(/\s+/g, ' ').trim();
  const button = `<tg-button type="callback_data" style="link" data="${openIdeaCallback(idea.id)}">${escapeHtml(title)}</tg-button>`;
  return { html: `${prefix}${button}`, textLength: prefix.length + title.length };
}

/**
 * Разметка списка идей для Rich Message. Если всё не помещается в одно сообщение,
 * список делится по строкам: заголовок только в первом, нумерация сквозная.
 */
export function listMessages(ideas: readonly Idea[]): string[] {
  const heading = listMessageText(ideas.length);
  const parts: string[][] = [[]];
  let bytes = Buffer.byteLength(heading);
  let length = heading.length;

  ideas.forEach((idea, index) => {
    const line = listLine(idea, index + 1);
    const lineBytes = Buffer.byteLength(line.html) + '<br>'.length;
    const lineLength = line.textLength + 1;
    const overflow =
      bytes + lineBytes > LIST_MAX_HTML_BYTES || length + lineLength > LIST_MAX_TEXT_LENGTH;
    if (overflow && parts[parts.length - 1].length > 0) {
      parts.push([]);
      bytes = 0;
      length = 0;
    }
    parts[parts.length - 1].push(line.html);
    bytes += lineBytes;
    length += lineLength;
  });

  return parts.map((lines, index) => {
    const title = index === 0 ? `<p>${heading}</p>` : '';
    return `${title}<p>${lines.join('<br>')}</p>`;
  });
}

export function skipKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: 'Пропустить', callback_data: ADD_SKIP_CALLBACK }]],
  };
}
