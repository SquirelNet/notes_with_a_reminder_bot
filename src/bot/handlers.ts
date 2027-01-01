import type { Bot, Context } from 'grammy';

import type { Idea, IdeaRepository } from '../db/ideas.ts';
import type { ReminderRepository } from '../db/reminders.ts';
import { parseReminderDelay } from '../domain/reminder.ts';
import { isStatusCode, statusLabel } from '../domain/status.ts';
import type { AccessService } from '../services/access.ts';
import { ADD_DESCRIPTION_MAX_LENGTH, ADD_TITLE_MAX_LENGTH, AddFlow } from './add-flow.ts';
import { type EditMessage, parseEditMessage } from './edit-message.ts';
import type { ReminderFlow } from './reminder-flow.ts';
import * as texts from './texts.ts';
import {
  ADD_SKIP_CALLBACK,
  cardKeyboard,
  cardMessage,
  formatReminderTime,
  listMessages,
  skipKeyboard,
  truncateText,
} from './views.ts';

export interface HandlerDeps {
  ideas: IdeaRepository;
  access: AccessService;
  addFlow: AddFlow;
  reminders: ReminderRepository;
  reminderFlow: ReminderFlow;
  now: () => Date;
}

/**
 * Возвращает имя команды из текста сообщения (без `@username` бота) или null.
 */
export function parseCommandName(text: string | undefined): string | null {
  if (text === undefined) return null;
  const match = /^\/([A-Za-z0-9_]+)(?:@\S+)?(?:\s|$)/.exec(text);
  return match === null ? null : match[1].toLowerCase();
}

export function isMessageNotModifiedError(error: unknown): boolean {
  return error instanceof Error && /message is not modified/i.test(error.message);
}

function senderId(ctx: Context): number {
  const id = ctx.from?.id;
  if (id === undefined) throw new Error('Обновление без отправителя');
  return id;
}

function parseIdeaId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function registerHandlers(bot: Bot, deps: HandlerDeps): void {
  const { ideas, access, addFlow, reminders, reminderFlow, now } = deps;

  function withAdminHelp(userId: number, text: string): string {
    return access.isAdmin(userId) ? `${text}\n${texts.ADMIN_COMMAND_HELP}` : text;
  }

  /**
   * Показывает карточку идеи: редактирует сообщение с кнопкой (список или карточку),
   * а если редактирование невозможно или не требуется — отправляет новым сообщением.
   */
  async function showCard(ctx: Context, idea: Idea): Promise<void> {
    const card = cardMessage(idea, {
      reminder: reminders.getForIdea(idea.id, idea.ownerId),
      canEdit: access.levelOf(senderId(ctx)) === 'full',
    });
    const options = { reply_markup: cardKeyboard(idea) };

    if (ctx.callbackQuery?.message !== undefined) {
      try {
        await ctx.editMessageText(card, options);
        return;
      } catch (error) {
        if (isMessageNotModifiedError(error)) return;
      }
    }

    await ctx.replyWithRichMessage(card, options);
  }

  /** Правка из сообщения с пометкой ✏️. Удачная правка прекращает незаконченный ввод. */
  async function handleEdit(ctx: Context, userId: number, edit: EditMessage): Promise<void> {
    if (edit.kind === 'no-marker') {
      await ctx.reply(texts.EDIT_NO_MARKER_TEXT);
      return;
    }

    const maxLength = edit.field === 'title' ? ADD_TITLE_MAX_LENGTH : ADD_DESCRIPTION_MAX_LENGTH;
    const value = truncateText(edit.value, maxLength);
    if (value === '') {
      await ctx.reply(texts.EDIT_EMPTY_TEXT);
      return;
    }

    addFlow.clear(userId);
    reminderFlow.clear(userId);
    const idea = ideas.updateText(edit.ideaId, userId, edit.field, value);
    if (idea === null) {
      await ctx.reply(texts.IDEA_NOT_FOUND_TEXT);
      return;
    }
    await showCard(ctx, idea);
  }

  async function saveIdea(
    ctx: Context,
    userId: number,
    title: string,
    description: string,
  ): Promise<void> {
    addFlow.clear(userId);
    const idea = ideas.create(userId, { title, description });
    await showCard(ctx, idea);
  }

  bot.command('start', async (ctx) => {
    const userId = senderId(ctx);
    addFlow.clear(userId);
    reminderFlow.clear(userId);
    await ctx.reply(withAdminHelp(userId, texts.WELCOME_TEXT));
  });

  bot.command('help', async (ctx) => {
    const userId = senderId(ctx);
    addFlow.clear(userId);
    reminderFlow.clear(userId);
    await ctx.reply(withAdminHelp(userId, texts.HELP_TEXT));
  });

  bot.command('list', async (ctx) => {
    const userId = senderId(ctx);
    addFlow.clear(userId);
    reminderFlow.clear(userId);

    const list = ideas.listByOwner(userId);
    if (list.length === 0) {
      await ctx.reply(texts.EMPTY_LIST_TEXT);
      return;
    }
    for (const html of listMessages(list)) {
      await ctx.replyWithRichMessage({ html, skip_entity_detection: true });
    }
  });

  bot.command('add', async (ctx) => {
    const userId = senderId(ctx);
    reminderFlow.clear(userId);
    addFlow.start(userId);
    await ctx.reply(texts.ADD_TITLE_PROMPT);
  });

  bot.command('cancel', async (ctx) => {
    const userId = senderId(ctx);
    const addCancelled = addFlow.clear(userId);
    const reminderCancelled = reminderFlow.clear(userId);
    if (addCancelled) {
      await ctx.reply(texts.ADD_CANCELLED_TEXT);
    } else if (reminderCancelled) {
      await ctx.reply(texts.REMIND_CANCELLED_TEXT);
    } else {
      await ctx.reply(texts.NOTHING_TO_CANCEL_TEXT);
    }
  });

  bot.on('message:text', async (ctx) => {
    const userId = senderId(ctx);
    const rawText = ctx.message.text;

    // Неизвестная команда сбрасывает незавершённый ввод и показывает подсказку.
    if (parseCommandName(rawText) !== null) {
      addFlow.clear(userId);
      reminderFlow.clear(userId);
      await ctx.reply(texts.UNKNOWN_INPUT_TEXT);
      return;
    }

    // Раньше незаконченного ввода: пометка однозначно говорит, чего хочет человек.
    // У бота username есть всегда, хотя тип grammY допускает его отсутствие.
    const edit = parseEditMessage(rawText, ctx.me.username ?? '');
    if (edit !== null) {
      await handleEdit(ctx, userId, edit);
      return;
    }

    const reminderState = reminderFlow.get(userId);
    if (reminderState !== undefined) {
      const minutes = parseReminderDelay(rawText);
      if (minutes === null) {
        await ctx.reply(texts.REMIND_DELAY_INVALID);
        return;
      }

      const idea = ideas.getByIdForOwner(reminderState.ideaId, userId);
      if (idea === null) {
        reminderFlow.clear(userId);
        await ctx.reply(texts.IDEA_NOT_FOUND_TEXT);
        return;
      }

      const remindAt = new Date(now().getTime() + minutes * 60_000);
      const reminder = reminders.setForIdea(idea.id, userId, remindAt.toISOString());
      reminderFlow.clear(userId);
      await ctx.reply(texts.reminderSetText(formatReminderTime(reminder.remindAt)));
      await showCard(ctx, idea);
      return;
    }

    const state = addFlow.get(userId);
    if (state === undefined) {
      await ctx.reply(texts.UNKNOWN_INPUT_TEXT);
      return;
    }

    if (state.step === 'title') {
      const title = truncateText(rawText.trim(), ADD_TITLE_MAX_LENGTH);
      if (title === '') {
        await ctx.reply(texts.EMPTY_TITLE_PROMPT);
        return;
      }
      addFlow.advanceToDescription(userId, title);
      await ctx.reply(texts.addDescriptionPrompt(title), { reply_markup: skipKeyboard() });
      return;
    }

    const description = truncateText(rawText.trim(), ADD_DESCRIPTION_MAX_LENGTH);
    await saveIdea(ctx, userId, state.title, description);
  });

  async function handleSkip(ctx: Context, userId: number): Promise<void> {
    const state = addFlow.get(userId);
    if (state === undefined || state.step !== 'description') {
      await ctx.answerCallbackQuery({ text: texts.ADD_SKIP_STALE_TEXT, show_alert: true });
      return;
    }
    await ctx.answerCallbackQuery();
    await saveIdea(ctx, userId, state.title, '');
  }

  bot.on('callback_query:data', async (ctx) => {
    const userId = senderId(ctx);
    const data = ctx.callbackQuery.data;

    if (data === ADD_SKIP_CALLBACK) {
      await handleSkip(ctx, userId);
      return;
    }

    if (data.startsWith('remind:')) {
      const ideaId = parseIdeaId(data.slice('remind:'.length));
      const idea = ideaId === null ? null : ideas.getByIdForOwner(ideaId, userId);
      if (idea === null) {
        await ctx.answerCallbackQuery({ text: texts.IDEA_NOT_FOUND_TEXT, show_alert: true });
        return;
      }
      addFlow.clear(userId);
      reminderFlow.start(userId, idea.id);
      await ctx.answerCallbackQuery();
      await ctx.reply(texts.REMIND_DELAY_PROMPT);
      return;
    }

    if (data.startsWith('open:')) {
      const ideaId = parseIdeaId(data.slice('open:'.length));
      const idea = ideaId === null ? null : ideas.getByIdForOwner(ideaId, userId);
      if (idea === null) {
        await ctx.answerCallbackQuery({ text: texts.IDEA_NOT_FOUND_TEXT, show_alert: true });
        return;
      }
      await ctx.answerCallbackQuery();
      await showCard(ctx, idea);
      return;
    }

    if (data.startsWith('status:')) {
      const [, rawId = '', statusCode = ''] = data.split(':');
      const ideaId = parseIdeaId(rawId);
      if (ideaId === null) {
        await ctx.answerCallbackQuery({ text: texts.IDEA_NOT_FOUND_TEXT, show_alert: true });
        return;
      }
      if (!isStatusCode(statusCode)) {
        await ctx.answerCallbackQuery({ text: texts.UNKNOWN_STATUS_TEXT });
        return;
      }

      const updated = ideas.updateStatus(ideaId, userId, statusCode);
      if (updated === null) {
        await ctx.answerCallbackQuery({ text: texts.IDEA_NOT_FOUND_TEXT, show_alert: true });
        return;
      }
      await ctx.answerCallbackQuery({
        text: texts.statusChangedText(statusLabel(updated.status)),
      });
      await showCard(ctx, updated);
      return;
    }

    await ctx.answerCallbackQuery({ text: texts.UNKNOWN_ACTION_TEXT });
  });
}
