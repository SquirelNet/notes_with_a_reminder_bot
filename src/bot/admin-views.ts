import type { AccessRequest, BotUser, Profile, UserAccess } from '../db/access.ts';
import type { AccessLevel } from '../services/access.ts';
import {
  TITLE_BUTTON_MAX_LENGTH,
  formatReminderTime,
  truncateText,
  type InlineKeyboardButton,
} from './views.ts';

export const ADMIN_PAGE_SIZE = 10;

export const ADMIN_MENU_CALLBACK = 'admin:menu';
export const ADMIN_REQUESTS_CALLBACK = 'admin:requests';
export const ADMIN_USERS_CALLBACK = 'admin:users';
export const ROLE_LIST_CALLBACK = 'role:list';
export const ROLE_CANDIDATES_CALLBACK = 'role:candidates';

const ACCESS_LABELS: Readonly<Record<UserAccess, string>> = {
  full: '✅ Полный доступ',
  restricted: '👁 Доступ ограничен',
  blocked: '⛔ Заблокирован',
};

const ACCESS_ACTIONS: readonly { access: UserAccess; text: string; callback: string }[] = [
  { access: 'full', text: '✅ Вернуть доступ', callback: 'user:restore' },
  { access: 'restricted', text: '👁 Ограничить доступ', callback: 'user:restrict' },
  { access: 'blocked', text: '⛔ Заблокировать', callback: 'user:block' },
];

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

/**
 * Карточка запроса. Если человека раньше ограничили или заблокировали, это видно сразу:
 * одобрение снимет такой статус.
 */
export function requestCard(request: AccessRequest, level: AccessLevel): string {
  return [
    '🔑 Запрос доступа',
    ...profileLines(request),
    ...(level === 'restricted' || level === 'blocked' ? [`Статус: ${ACCESS_LABELS[level]}`] : []),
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

function userStatus(user: BotUser): string {
  if (user.isMainAdmin) return '👑 Главный администратор';
  return user.isAdmin ? '🛡 Администратор' : ACCESS_LABELS[user.access];
}

export function userCard(user: BotUser): string {
  return ['👤 Пользователь', ...profileLines(user), `Статус: ${userStatus(user)}`].join('\n');
}

/** Кнопка человека в списке; openCallback открывает его карточку в нужном разделе. */
export function userButton(user: BotUser, openCallback = 'admin:user'): InlineKeyboardButton {
  const icon = userStatus(user).split(' ')[0];
  return {
    text: truncateText(`${icon} ${profileLabel(user)}`, TITLE_BUTTON_MAX_LENGTH),
    callback_data: `${openCallback}:${user.telegramId}`,
  };
}

/** Кнопки смены доступа, кроме уже действующего. */
export function accessActionRows(user: BotUser): Rows {
  return ACCESS_ACTIONS.filter((action) => action.access !== user.access).map((action) => [
    { text: action.text, callback_data: `${action.callback}:${user.telegramId}` },
  ]);
}

/** Кнопка назначения или снятия; для главного администратора и людей без полного доступа её нет. */
export function roleActionRows(user: BotUser): Rows {
  if (user.isMainAdmin || user.access !== 'full') return [];
  return [
    [
      user.isAdmin
        ? { text: 'Снять администратора', callback_data: `role:revoke:${user.telegramId}` }
        : { text: '🛡 Назначить администратором', callback_data: `role:grant:${user.telegramId}` },
    ],
  ];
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
