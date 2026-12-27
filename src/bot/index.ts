import { Bot, type BotConfig, type Context, type NextFunction } from 'grammy';
import type { BotFullInfo } from 'grammy/types';

import type { AccessRepository } from '../db/access.ts';
import type { IdeaRepository } from '../db/ideas.ts';
import type { ReminderRepository } from '../db/reminders.ts';
import { AccessService } from '../services/access.ts';
import { AddFlow } from './add-flow.ts';
import { parseCommandName, registerHandlers } from './handlers.ts';
import { ReminderFlow } from './reminder-flow.ts';
import { ACCESS_DENIED_TEXT } from './texts.ts';

export interface BotDependencies {
  botToken: string;
  allowedUserIds?: readonly number[];
  ideas: IdeaRepository;
  accessRepo: AccessRepository;
  reminders: ReminderRepository;
  now?: () => Date;
  botInfo?: BotFullInfo;
}

/**
 * Пропускает дальше только разрешённых пользователей.
 * При пустом allowlist первый `/start` назначает владельца.
 */
export function createAccessMiddleware(access: AccessService) {
  return async (ctx: Context, next: NextFunction): Promise<void> => {
    const userId = ctx.from?.id;
    if (userId === undefined) return;

    if (parseCommandName(ctx.message?.text) === 'start') {
      access.claimOwnershipIfUnconfigured(userId);
    }

    if (!access.isAllowed(userId)) {
      if (ctx.callbackQuery !== undefined) {
        await ctx.answerCallbackQuery({ text: ACCESS_DENIED_TEXT });
      } else if (ctx.chat !== undefined) {
        await ctx.reply(ACCESS_DENIED_TEXT);
      }
      return;
    }

    await next();
  };
}

export function createBot(deps: BotDependencies): Bot {
  const config: BotConfig<Context> = {};
  if (deps.botInfo !== undefined) config.botInfo = deps.botInfo;

  const bot = new Bot(deps.botToken, config);
  const access = new AccessService(deps.allowedUserIds ?? [], deps.accessRepo);
  const addFlow = new AddFlow();
  const reminderFlow = new ReminderFlow();
  const now = deps.now ?? (() => new Date());

  bot.use(createAccessMiddleware(access));
  registerHandlers(bot, {
    ideas: deps.ideas,
    access,
    addFlow,
    reminders: deps.reminders,
    reminderFlow,
    now,
  });

  return bot;
}
