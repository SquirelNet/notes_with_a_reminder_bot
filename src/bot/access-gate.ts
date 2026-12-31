import type { Context, NextFunction } from 'grammy';
import type { User } from 'grammy/types';

import type { AccessRepository, Profile } from '../db/access.ts';
import type { AccessService } from '../services/access.ts';
import { requestCard, requestDecisionKeyboard } from './admin-views.ts';
import { parseCommandName } from './handlers.ts';
import { notify } from './notify.ts';
import * as texts from './texts.ts';

const NAME_MAX_LENGTH = 128;

/** Имя собирается в одну строку, чтобы переносами нельзя было подделать поля карточки. */
export function profileOf(user: User): Profile {
  const name = [user.first_name, user.last_name ?? ''].join(' ').replace(/\s+/gu, ' ').trim();
  return {
    telegramId: user.id,
    name: Array.from(name).slice(0, NAME_MAX_LENGTH).join(''),
    username: user.username ?? null,
  };
}

/**
 * Пропускает дальше только пользователей бота. Остальным отказывает,
 * а на `/start` в личном чате создаёт запрос доступа.
 */
export function createAccessGate(access: AccessService, accessRepo: AccessRepository) {
  async function requestAccess(ctx: Context, user: User): Promise<void> {
    const result = access.requestAccess(profileOf(user));
    if (result.kind === 'pending') {
      await ctx.reply(texts.REQUEST_PENDING_TEXT);
      return;
    }
    if (result.kind === 'cooldown') {
      await ctx.reply(texts.requestCooldownText(result.minutesLeft));
      return;
    }

    for (const adminId of accessRepo.listAdminIds()) {
      await notify(ctx.api, adminId, requestCard(result.request), {
        inline_keyboard: requestDecisionKeyboard(result.request.id),
      });
    }
    await ctx.reply(texts.REQUEST_SENT_TEXT);
  }

  return async (ctx: Context, next: NextFunction): Promise<void> => {
    const user = ctx.from;
    if (user === undefined) return;

    if (access.isAllowed(user.id)) {
      await next();
      return;
    }

    if (ctx.callbackQuery !== undefined) {
      await ctx.answerCallbackQuery({ text: texts.ACCESS_DENIED_TEXT, show_alert: true });
      return;
    }
    // Служебные обновления (блокировка бота, правка сообщения) ответа не требуют.
    if (ctx.message === undefined) return;

    if (ctx.chat?.type === 'private' && parseCommandName(ctx.message.text) === 'start') {
      await requestAccess(ctx, user);
      return;
    }
    await ctx.reply(texts.ACCESS_DENIED_TEXT);
  };
}
