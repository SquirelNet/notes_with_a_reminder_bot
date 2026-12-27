import type { Idea } from '../db/ideas.ts';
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

export function openIdeaCallback(ideaId: number): string {
  return `open:${ideaId}`;
}

export function setStatusCallback(ideaId: number, status: string): string {
  return `status:${ideaId}:${status}`;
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

export function formatCard(idea: Idea): string {
  const header = `#${idea.id} · ${statusLabel(idea.status)}`;
  const lines = [header, idea.title];
  if (idea.description.trim() !== '') {
    lines.push('', idea.description);
  }
  return lines.join('\n');
}

/**
 * Inline-клавиатура карточки: по кнопке на каждый статус, кроме текущего, по две в ряд.
 */
export function cardKeyboard(idea: Idea): InlineKeyboardMarkup {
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
