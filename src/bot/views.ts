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
 * Пределы одной части списка. Telegram принимает до 65 536 байт разметки,
 * 32 768 символов текста и 500 блоков (498 пунктов с заголовком), здесь взято с запасом.
 */
export const LIST_MAX_HTML_BYTES = 60_000;
export const LIST_MAX_TEXT_LENGTH = 30_000;
export const LIST_MAX_ITEMS = 450;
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

/** Пункт списка: метка статуса и название — кнопка в виде ссылки. Номер рисует Telegram. */
function listItem(idea: Idea): { html: string; textLength: number } {
  const marker = `${getStatus(idea.status).emoji} `;
  const title = idea.title.replace(/\s+/g, ' ').trim();
  const button = `<tg-button type="callback_data" style="link" data="${openIdeaCallback(idea.id)}">${escapeHtml(title)}</tg-button>`;
  return { html: `<li>${marker}${button}</li>`, textLength: marker.length + title.length };
}

/**
 * Разметка списка идей для Rich Message: нумерованный список, в котором перенос названия
 * встаёт под названием. Если всё не помещается в одно сообщение, список делится по пунктам:
 * заголовок только в первом, нумерация сквозная.
 */
export function listMessages(ideas: readonly Idea[]): string[] {
  const heading = listMessageText(ideas.length);
  const wrap = (items: readonly string[], start: number): string => {
    const title = start === 1 ? `<p>${heading}</p>` : '';
    return `${title}<ol start="${start}">${items.join('')}</ol>`;
  };

  const messages: string[] = [];
  let items: string[] = [];
  let start = 1;
  let bytes = Buffer.byteLength(wrap([], start));
  let length = heading.length;

  ideas.forEach((idea, index) => {
    const item = listItem(idea);
    const itemBytes = Buffer.byteLength(item.html);
    const overflow =
      items.length === LIST_MAX_ITEMS ||
      bytes + itemBytes > LIST_MAX_HTML_BYTES ||
      length + item.textLength > LIST_MAX_TEXT_LENGTH;
    if (overflow && items.length > 0) {
      messages.push(wrap(items, start));
      items = [];
      start = index + 1;
      bytes = Buffer.byteLength(wrap([], start));
      length = 0;
    }
    items.push(item.html);
    bytes += itemBytes;
    length += item.textLength;
  });
  messages.push(wrap(items, start));

  return messages;
}

export function skipKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: 'Пропустить', callback_data: ADD_SKIP_CALLBACK }]],
  };
}
