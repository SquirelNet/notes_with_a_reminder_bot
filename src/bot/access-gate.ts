import type { Context, NextFunction } from 'grammy';
import type { User } from 'grammy/types';

import type { AccessRepository, Profile } from '../db/access.ts';
import type { AccessLevel, AccessService } from '../services/access.ts';
import { requestCard, requestDecisionKeyboard } from './admin-views.ts';
import { parseCommandName } from './handlers.ts';
import { notify } from './notify.ts';
import * as texts from './texts.ts';

const NAME_MAX_LENGTH = 128;

const DENIAL_TEXTS: Readonly<Record<Exclude<AccessLevel, 'full'>, string>> = {
  none: texts.ACCESS_DENIED_TEXT,
  restricted: texts.ACCESS_RESTRICTED_TEXT,
  blocked: texts.ACCESS_BLOCKED_TEXT,
};

/** Всё, что доступно при ограничении. Остальное запрещено, включая будущие команды. */
const READ_ONLY_COMMANDS: readonly string[] = ['list', 'help'];
const READ_ONLY_CALLBACK_PREFIX = 'open:';

function isReadOnlyAction(ctx: Context): boolean {
  if (ctx.callbackQuery !== undefined) {
    return ctx.callbackQuery.data?.startsWith(READ_ONLY_CALLBACK_PREFIX) ?? false;
  }
  const command = parseCommandName(ctx.message?.text);
  return command !== null && READ_ONLY_COMMANDS.includes(command);
}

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
 * Пропускает дальше пользователей с полным доступом, а ограниченных только к просмотру.
 * Остальным отказывает, на `/start` в личном чате создаёт запрос доступа.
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
      await notify(ctx.api, adminId, requestCard(result.request, access.levelOf(user.id)), {
        inline_keyboard: requestDecisionKeyboard(result.request.id),
      });
    }
    await ctx.reply(texts.REQUEST_SENT_TEXT);
  }

  return async (ctx: Context, next: NextFunction): Promise<void> => {
    const user = ctx.from;
    if (user === undefined) return;

    accessRepo.updateProfile(profileOf(user));
    const level = access.levelOf(user.id);
    if (level === 'full' || (level === 'restricted' && isReadOnlyAction(ctx))) {
      await next();
      return;
    }

    if (ctx.callbackQuery !== undefined) {
      await ctx.answerCallbackQuery({ text: DENIAL_TEXTS[level], show_alert: true });
      return;
    }
    // Служебные обновления (блокировка бота, правка сообщения) ответа не требуют.
    if (ctx.message === undefined) return;

    if (parseCommandName(ctx.message.text) === 'start') {
      if (ctx.chat?.type === 'private') await requestAccess(ctx, user);
      else await ctx.reply(texts.REQUEST_PRIVATE_ONLY_TEXT);
      return;
    }
    await ctx.reply(DENIAL_TEXTS[level]);
  };
}
