import { Bot, type BotConfig, type Context } from 'grammy';
import type { BotFullInfo } from 'grammy/types';

import type { AccessRepository } from '../db/access.ts';
import type { IdeaRepository } from '../db/ideas.ts';
import type { ReminderRepository } from '../db/reminders.ts';
import { AccessService } from '../services/access.ts';
import { createAccessGate } from './access-gate.ts';
import { AddFlow } from './add-flow.ts';
import { registerAdminHandlers } from './admin.ts';
import { registerHandlers } from './handlers.ts';
import { ReminderFlow } from './reminder-flow.ts';

export interface BotDependencies {
  botToken: string;
  adminUserId: number;
  accessRequestCooldownMinutes: number;
  ideas: IdeaRepository;
  accessRepo: AccessRepository;
  reminders: ReminderRepository;
  now?: () => Date;
  botInfo?: BotFullInfo;
}

export function createBot(deps: BotDependencies): Bot {
  const config: BotConfig<Context> = {};
  if (deps.botInfo !== undefined) config.botInfo = deps.botInfo;

  const bot = new Bot(deps.botToken, config);
  deps.accessRepo.setMainAdmin(deps.adminUserId);
  const now = deps.now ?? (() => new Date());
  const access = new AccessService(deps.accessRepo, {
    cooldownMinutes: deps.accessRequestCooldownMinutes,
    now,
  });
  const addFlow = new AddFlow();
  const reminderFlow = new ReminderFlow();

  bot.use(createAccessGate(access, deps.accessRepo));
  // Раньше общих обработчиков: те отвечают на любую команду и кнопку.
  registerAdminHandlers(bot, { access, accessRepo: deps.accessRepo, addFlow, reminderFlow });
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
