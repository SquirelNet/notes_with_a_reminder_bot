import type { Bot, Context } from 'grammy';

import type { AccessRepository } from '../db/access.ts';
import type { AccessService } from '../services/access.ts';
import type { AddFlow } from './add-flow.ts';
import {
  ADMIN_MENU_CALLBACK,
  ADMIN_REQUESTS_CALLBACK,
  backRow,
  pageRows,
  requestButton,
  requestCard,
  requestDecisionKeyboard,
} from './admin-views.ts';
import { isMessageNotModifiedError } from './handlers.ts';
import { notify } from './notify.ts';
import type { ReminderFlow } from './reminder-flow.ts';
import * as texts from './texts.ts';
import type { InlineKeyboardButton } from './views.ts';

export interface AdminDeps {
  access: AccessService;
  accessRepo: AccessRepository;
  addFlow: AddFlow;
  reminderFlow: ReminderFlow;
}

/** Обработчик кнопки: получает ID администратора и число из данных кнопки. */
type AdminAction = (ctx: Context, adminId: number, value: number) => Promise<void>;

const ADMIN_CALLBACK = /^(?:admin|req):/;

/**
 * Команда `/admin` и кнопки управления доступом. Права проверяются при каждом нажатии:
 * кнопки остаются в старых сообщениях и после того, как человек перестал быть администратором.
 */
export function registerAdminHandlers(bot: Bot, deps: AdminDeps): void {
  const { access, accessRepo, addFlow, reminderFlow } = deps;

  async function show(ctx: Context, text: string, rows: InlineKeyboardButton[][]): Promise<void> {
    const options = { reply_markup: { inline_keyboard: rows } };
    if (ctx.callbackQuery?.message !== undefined) {
      try {
        await ctx.editMessageText(text, options);
        return;
      } catch (error) {
        if (isMessageNotModifiedError(error)) return;
      }
    }
    await ctx.reply(text, options);
  }

  async function showMenu(ctx: Context): Promise<void> {
    const pending = accessRepo.listPendingRequests().length;
    await show(ctx, texts.ADMIN_MENU_TEXT, [
      [{ text: `🔑 Запросы (${pending})`, callback_data: `${ADMIN_REQUESTS_CALLBACK}:0` }],
    ]);
  }

  const showRequests: AdminAction = async (ctx, _adminId, page) => {
    await ctx.answerCallbackQuery();
    const pending = accessRepo.listPendingRequests();
    await show(
      ctx,
      pending.length === 0 ? texts.NO_REQUESTS_TEXT : texts.requestsTitle(pending.length),
      [
        ...pageRows(pending, page, ADMIN_REQUESTS_CALLBACK, requestButton),
        backRow('Меню', ADMIN_MENU_CALLBACK),
      ],
    );
  };

  const backToRequests = backRow('К запросам', `${ADMIN_REQUESTS_CALLBACK}:0`);

  async function answerAlreadyDecided(ctx: Context, requestId: number): Promise<void> {
    await ctx.answerCallbackQuery({ text: texts.REQUEST_ALREADY_DECIDED_TEXT });
    const request = accessRepo.getRequest(requestId);
    if (request === null) return;
    await show(ctx, `${requestCard(request)}\n\n${texts.requestOutcome(request.status)}`, [
      backToRequests,
    ]);
  }

  const showRequest: AdminAction = async (ctx, _adminId, requestId) => {
    const request = accessRepo.getRequest(requestId);
    if (request === null || request.status !== 'pending') {
      await answerAlreadyDecided(ctx, requestId);
      return;
    }
    await ctx.answerCallbackQuery();
    await show(ctx, requestCard(request), [...requestDecisionKeyboard(requestId), backToRequests]);
  };

  function decide(decision: 'approved' | 'rejected'): AdminAction {
    return async (ctx, adminId, requestId) => {
      const request = accessRepo.decideRequest(requestId, decision, adminId);
      if (request === null) {
        await answerAlreadyDecided(ctx, requestId);
        return;
      }

      const delivered = await notify(
        ctx.api,
        request.telegramId,
        decision === 'approved' ? texts.ACCESS_GRANTED_TEXT : texts.ACCESS_REJECTED_TEXT,
      );
      const outcome = texts.requestOutcome(decision);
      await ctx.answerCallbackQuery({ text: outcome });
      await show(
        ctx,
        [requestCard(request), '', outcome, ...(delivered ? [] : [texts.NOT_DELIVERED_TEXT])].join(
          '\n',
        ),
        [backToRequests],
      );
    };
  }

  const actions: Readonly<Record<string, AdminAction>> = {
    'admin:requests': showRequests,
    'admin:request': showRequest,
    'req:approve': decide('approved'),
    'req:reject': decide('rejected'),
  };

  bot.command('admin', async (ctx) => {
    const userId = ctx.from?.id;
    if (userId === undefined) return;
    addFlow.clear(userId);
    reminderFlow.clear(userId);

    if (!access.isAdmin(userId)) {
      await ctx.reply(texts.ADMIN_ONLY_TEXT);
    } else if (ctx.chat.type !== 'private') {
      await ctx.reply(texts.ADMIN_PRIVATE_ONLY_TEXT);
    } else {
      await showMenu(ctx);
    }
  });

  bot.callbackQuery(ADMIN_CALLBACK, async (ctx) => {
    const userId = ctx.from.id;
    if (!access.isAdmin(userId)) {
      await ctx.answerCallbackQuery({ text: texts.ADMIN_ONLY_TEXT, show_alert: true });
      return;
    }

    const data = ctx.callbackQuery.data;
    if (data === ADMIN_MENU_CALLBACK) {
      await ctx.answerCallbackQuery();
      await showMenu(ctx);
      return;
    }

    const match = /^([a-z]+:[a-z]+):(\d{1,15})$/.exec(data);
    const action = match === null ? undefined : actions[match[1]];
    if (match === null || action === undefined) {
      await ctx.answerCallbackQuery({ text: texts.UNKNOWN_ACTION_TEXT });
      return;
    }
    await action(ctx, userId, Number(match[2]));
  });
}
