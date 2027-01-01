import assert from 'node:assert/strict';

import type { Bot } from 'grammy';
import type {
  BotFullInfo,
  CallbackQuery,
  InputRichBlock,
  InputRichMessage,
  Message,
  RichText,
  Update,
  User,
} from 'grammy/types';
import type { DatabaseSync } from 'node:sqlite';

import { createBot } from '../src/bot/index.ts';
import { cardMessage, reminderNotification } from '../src/bot/views.ts';
import type { InlineKeyboardButton, InlineKeyboardMarkup } from '../src/bot/views.ts';
import { AccessRepository } from '../src/db/access.ts';
import { openDatabase } from '../src/db/connection.ts';
import { type Idea, IdeaRepository } from '../src/db/ideas.ts';
import { type Reminder, ReminderRepository } from '../src/db/reminders.ts';

export const TEST_BOT_TOKEN = '123456:TEST-token';
export const DEFAULT_ADMIN_ID = 1000;

export const TEST_BOT_INFO: BotFullInfo = {
  id: 999,
  is_bot: true,
  first_name: 'Idea Test Bot',
  username: 'idea_test_bot',
  can_join_groups: false,
  can_read_all_group_messages: false,
  supports_guest_queries: false,
  supports_inline_queries: false,
  needs_inline_query_location: false,
  can_connect_to_business: false,
  has_main_web_app: false,
  has_topics_enabled: false,
  allows_users_to_create_topics: false,
  has_topic_sidebar: false,
  can_manage_bots: false,
  supports_join_request_queries: false,
};

let nextUpdateId = 1;
let nextCallbackId = 1;

export function makeUser(id: number, firstName = 'Test'): User {
  return { id, is_bot: false, first_name: firstName };
}

const botUser: User = {
  id: TEST_BOT_INFO.id,
  is_bot: true,
  first_name: TEST_BOT_INFO.first_name,
  username: TEST_BOT_INFO.username,
};

export interface MessageUpdateOptions {
  messageId?: number;
  chatId?: number;
  chatType?: 'private' | 'group';
  /** Имя и username отправителя. */
  from?: Partial<User>;
}

export function messageUpdate(
  userId: number,
  text: string,
  options: MessageUpdateOptions = {},
): Update {
  const message: Message & Update.NonChannel = {
    message_id: options.messageId ?? 1,
    date: Math.floor(Date.now() / 1000),
    chat:
      options.chatType === 'group'
        ? { id: options.chatId ?? -1, type: 'group', title: 'Test' }
        : { id: options.chatId ?? userId, type: 'private', first_name: 'Test' },
    from: { ...makeUser(userId), ...options.from },
    text,
  } as Message & Update.NonChannel;

  const commandMatch = /^\/[A-Za-z0-9_]+(?:@\S+)?(?:\s|$)/.exec(text);
  if (commandMatch !== null) {
    message.entities = [
      { type: 'bot_command', offset: 0, length: commandMatch[0].trimEnd().length },
    ];
  }

  return { update_id: nextUpdateId++, message };
}

export interface CallbackUpdateOptions {
  messageId?: number;
  messageText?: string;
}

export function callbackUpdate(
  userId: number,
  data: string,
  options: CallbackUpdateOptions = {},
): Update {
  const message: Message = {
    message_id: options.messageId ?? 1,
    date: Math.floor(Date.now() / 1000),
    chat: { id: userId, type: 'private', first_name: 'Test' },
    from: botUser,
    text: options.messageText ?? 'Карточка или список идей',
  };
  const callbackQuery: CallbackQuery = {
    id: `callback-${nextCallbackId++}`,
    from: makeUser(userId),
    chat_instance: 'test-instance',
    data,
    message: message as CallbackQuery['message'],
  };
  return { update_id: nextUpdateId++, callback_query: callbackQuery };
}

export async function sendMessage(
  bot: Bot,
  userId: number,
  text: string,
  options?: MessageUpdateOptions,
): Promise<void> {
  await bot.handleUpdate(messageUpdate(userId, text, options));
}

export async function clickButton(
  bot: Bot,
  userId: number,
  data: string,
  options?: CallbackUpdateOptions,
): Promise<void> {
  await bot.handleUpdate(callbackUpdate(userId, data, options));
}

export type EditMessageBehavior = 'ok' | 'not-modified' | 'unavailable';
export type SendMessageBehavior = 'ok' | 'fail';

export interface ApiCall {
  method: string;
  payload: Record<string, unknown>;
}

export interface ApiStub {
  calls: ApiCall[];
  setEditBehavior(behavior: EditMessageBehavior): void;
  setSendBehavior(behavior: SendMessageBehavior): void;
  /** Отправка в этот чат завершается ошибкой, как если бы человек заблокировал бота. */
  failSendTo(chatId: number): void;
  /** Telegram отклоняет ответы на нажатия, как на слишком давние. */
  failCallbackAnswers(): void;
  clear(): void;
  callsOf(method: string): ApiCall[];
  lastCall(method: string): ApiCall | undefined;
}

const NOT_MODIFIED_DESCRIPTION =
  'Bad Request: message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message';

/**
 * Подменяет исходящие вызовы Telegram Bot API: запоминает их и не ходит в сеть.
 */
export function installApiStub(bot: Bot): ApiStub {
  const calls: ApiCall[] = [];
  let editBehavior: EditMessageBehavior = 'ok';
  let sendBehavior: SendMessageBehavior = 'ok';
  const unreachable = new Set<unknown>();
  let callbackAnswersFail = false;

  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });

    if (method === 'editMessageText' && editBehavior === 'not-modified') {
      return { ok: false, error_code: 400, description: NOT_MODIFIED_DESCRIPTION } as never;
    }
    if (method === 'editMessageText' && editBehavior === 'unavailable') {
      return {
        ok: false,
        error_code: 400,
        description: 'Bad Request: message to edit not found',
      } as never;
    }
    if (method === 'answerCallbackQuery' && callbackAnswersFail) {
      return {
        ok: false,
        error_code: 400,
        description: 'Bad Request: query is too old and response timeout expired',
      } as never;
    }
    const chatId = (payload as { chat_id?: unknown }).chat_id;
    const sends = method === 'sendMessage' || method === 'sendRichMessage';
    if (sends && (sendBehavior === 'fail' || unreachable.has(chatId))) {
      return {
        ok: false,
        error_code: 403,
        description: 'Forbidden: bot was blocked by the user',
      } as never;
    }

    return { ok: true, result: true } as never;
  });

  return {
    calls,
    setEditBehavior(behavior) {
      editBehavior = behavior;
    },
    setSendBehavior(behavior) {
      sendBehavior = behavior;
    },
    failSendTo(chatId) {
      unreachable.add(chatId);
    },
    failCallbackAnswers() {
      callbackAnswersFail = true;
    },
    clear() {
      calls.length = 0;
    },
    callsOf(method) {
      return calls.filter((call) => call.method === method);
    },
    lastCall(method) {
      for (let index = calls.length - 1; index >= 0; index -= 1) {
        if (calls[index].method === method) return calls[index];
      }
      return undefined;
    },
  };
}

function richText(text: RichText): string {
  if (typeof text === 'string') return text;
  if (Array.isArray(text)) return text.map(richText).join('');
  return text.type === 'button' ? richText(text.button.text) : '';
}

function blocksText(blocks: readonly InputRichBlock[]): string {
  return blocks.map((block) => (block.type === 'paragraph' ? richText(block.text) : '')).join('\n');
}

/** Видимый текст сообщения: обычного или карточки из блоков. */
export function messageText(payload: Record<string, unknown>): string {
  const blocks = (payload.rich_message as InputRichMessage | undefined)?.blocks;
  return blocks === undefined ? String(payload.text) : blocksText(blocks);
}

/** Текст карточки идеи, каким его увидит человек с полным доступом. */
export function cardText(idea: Idea, reminder?: Reminder | null): string {
  return blocksText(cardMessage(idea, { reminder }).blocks ?? []);
}

/** Текст уведомления о напоминании. */
export function notificationText(idea: Idea): string {
  return blocksText(reminderNotification(idea).blocks ?? []);
}

/** Обычные сообщения и карточки по порядку отправки. Списки идей сюда не входят. */
export function sentMessages(api: ApiStub): ApiCall[] {
  return api.calls.filter(
    (call) =>
      call.method === 'sendMessage' ||
      (call.method === 'sendRichMessage' &&
        (call.payload.rich_message as InputRichMessage).blocks !== undefined),
  );
}

export function lastSent(api: ApiStub): ApiCall {
  const last = sentMessages(api).at(-1);
  assert.ok(last, 'ожидалось отправленное сообщение, но его не было');
  return last;
}

export function sentTexts(api: ApiStub): string[] {
  return sentMessages(api).map((call) => messageText(call.payload));
}

export function lastSentText(api: ApiStub): string {
  return messageText(lastSent(api).payload);
}
/** Разметка сообщений со списком идей, по порядку отправки. */
export function sentLists(api: ApiStub): string[] {
  return api
    .callsOf('sendRichMessage')
    .map((call) => (call.payload.rich_message as InputRichMessage).html)
    .filter((html) => html !== undefined);
}

/** Нажимаемые названия из разметки списка. */
export function listItems(html: string): { data: string; title: string }[] {
  const button = /<tg-button type="callback_data" style="link" data="([^"]+)">([^<]*)<\/tg-button>/g;
  return [...html.matchAll(button)].map(([, data, title]) => ({ data, title }));
}

/** Тексты, отправленные в конкретный чат. */
export function textsTo(api: ApiStub, chatId: number): string[] {
  return sentMessages(api)
    .filter((call) => call.payload.chat_id === chatId)
    .map((call) => messageText(call.payload));
}

export function lastTextTo(api: ApiStub, chatId: number): string {
  const last = textsTo(api, chatId).at(-1);
  assert.ok(last !== undefined, `ожидалось сообщение в чат ${chatId}`);
  return last;
}

export function buttonsOf(payload: Record<string, unknown> | undefined): InlineKeyboardButton[] {
  const markup = payload?.reply_markup as InlineKeyboardMarkup | undefined;
  return markup?.inline_keyboard.flat() ?? [];
}

/** Прячет ожидаемые ошибки доставки из вывода тестов. */
export async function silenceErrors(run: () => Promise<void>): Promise<void> {
  const original = console.error;
  console.error = () => {};
  try {
    await run();
  } finally {
    console.error = original;
  }
}

export function lastEditedText(api: ApiStub): string {
  const calls = api.callsOf('editMessageText');
  const last = calls[calls.length - 1];
  assert.ok(last, 'ожидался вызов editMessageText, но его не было');
  return messageText(last.payload);
}

export function lastCallbackAnswer(api: ApiStub): Record<string, unknown> {
  const call = api.lastCall('answerCallbackQuery');
  assert.ok(call, 'ожидался вызов answerCallbackQuery, но его не было');
  return call.payload;
}

export interface TestBot {
  bot: Bot;
  api: ApiStub;
  db: DatabaseSync;
  ideas: IdeaRepository;
  accessRepo: AccessRepository;
  reminders: ReminderRepository;
  close(): void;
}

export interface CreateTestBotOptions {
  dbPath?: string;
  /** Главный администратор из настройки. */
  adminUserId?: number;
  /** Обычные пользователи, заранее записанные в базу. Без настроек это пользователь 1. */
  users?: number[];
  cooldownMinutes?: number;
  now?: () => Date;
}

export function createTestBot(options: CreateTestBotOptions = {}): TestBot {
  const db = openDatabase(options.dbPath ?? ':memory:');
  const ideas = new IdeaRepository(db, options.now);
  const accessRepo = new AccessRepository(db, options.now);
  const reminders = new ReminderRepository(db, options.now);
  const users = options.users ?? (options.adminUserId === undefined ? [1] : []);
  for (const userId of users) accessRepo.addUser(userId);
  const bot = createBot({
    botToken: TEST_BOT_TOKEN,
    // По умолчанию вне номеров, которыми пользуются тесты обычных команд.
    adminUserId: options.adminUserId ?? DEFAULT_ADMIN_ID,
    accessRequestCooldownMinutes: options.cooldownMinutes ?? 5,
    ideas,
    accessRepo,
    reminders,
    now: options.now,
    botInfo: TEST_BOT_INFO,
  });
  const api = installApiStub(bot);

  return {
    bot,
    api,
    db,
    ideas,
    accessRepo,
    reminders,
    close() {
      db.close();
    },
  };
}
