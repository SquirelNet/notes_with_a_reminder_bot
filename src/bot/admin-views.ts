import type { AccessRequest, Profile } from '../db/access.ts';
import {
  TITLE_BUTTON_MAX_LENGTH,
  formatReminderTime,
  truncateText,
  type InlineKeyboardButton,
} from './views.ts';

export const ADMIN_PAGE_SIZE = 10;

export const ADMIN_MENU_CALLBACK = 'admin:menu';
export const ADMIN_REQUESTS_CALLBACK = 'admin:requests';

type Rows = InlineKeyboardButton[][];

export function profileLabel(profile: Profile): string {
  const name = profile.name === '' ? `ID ${profile.telegramId}` : profile.name;
  return profile.username === null ? name : `${name} (@${profile.username})`;
}

function profileLines(profile: Profile): string[] {
  return [
    `Имя: ${profile.name === '' ? 'не указано' : profile.name}`,
    `Username: ${profile.username === null ? 'не указан' : `@${profile.username}`}`,
    `ID: ${profile.telegramId}`,
  ];
}

export function requestCard(request: AccessRequest): string {
  return [
    '🔑 Запрос доступа',
    ...profileLines(request),
    `Отправлен: ${formatReminderTime(request.createdAt)}`,
  ].join('\n');
}

export function requestDecisionKeyboard(requestId: number): Rows {
  return [
    [
      { text: '✅ Одобрить', callback_data: `req:approve:${requestId}` },
      { text: '❌ Отклонить', callback_data: `req:reject:${requestId}` },
    ],
  ];
}

export function backRow(text: string, callbackData: string): InlineKeyboardButton[] {
  return [{ text: `⬅️ ${text}`, callback_data: callbackData }];
}

export function requestButton(request: AccessRequest): InlineKeyboardButton {
  return {
    text: truncateText(profileLabel(request), TITLE_BUTTON_MAX_LENGTH),
    callback_data: `admin:request:${request.id}`,
  };
}

/**
 * Страница списка: по одной кнопке в ряд и переходы, если страниц несколько.
 * Номер за пределами списка приводится к ближайшей существующей странице:
 * список мог сократиться, пока сообщение было открыто.
 */
export function pageRows<T>(
  items: readonly T[],
  page: number,
  sectionCallback: string,
  toButton: (item: T) => InlineKeyboardButton,
): Rows {
  const lastPage = Math.max(0, Math.ceil(items.length / ADMIN_PAGE_SIZE) - 1);
  const current = Math.min(page, lastPage);
  const start = current * ADMIN_PAGE_SIZE;
  const rows: Rows = items.slice(start, start + ADMIN_PAGE_SIZE).map((item) => [toButton(item)]);

  const navigation: InlineKeyboardButton[] = [];
  if (current > 0) {
    navigation.push({ text: '◀️', callback_data: `${sectionCallback}:${current - 1}` });
  }
  if (current < lastPage) {
    navigation.push({ text: '▶️', callback_data: `${sectionCallback}:${current + 1}` });
  }
  if (navigation.length > 0) rows.push(navigation);
  return rows;
}
