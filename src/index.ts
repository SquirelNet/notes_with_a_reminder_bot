import dotenv from 'dotenv';

import { createBot } from './bot/index.ts';
import { ConfigError, loadConfig, type AppConfig } from './config.ts';
import { AccessRepository } from './db/access.ts';
import { openDatabase } from './db/connection.ts';
import { IdeaRepository } from './db/ideas.ts';
import { ReminderRepository } from './db/reminders.ts';
import { startReminderScheduler } from './services/reminders.ts';

dotenv.config({ quiet: true });

async function main(): Promise<void> {
  let config: AppConfig;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`Ошибка конфигурации: ${error.message}`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  const db = openDatabase(config.dbPath);
  const reminders = new ReminderRepository(db);
  const bot = createBot({
    botToken: config.botToken,
    adminUserId: config.adminUserId,
    accessRequestCooldownMinutes: config.accessRequestCooldownMinutes,
    ideas: new IdeaRepository(db),
    accessRepo: new AccessRepository(db),
    reminders,
  });

  bot.catch((error) => {
    console.error('Ошибка обработки обновления:', error.error);
  });

  process.once('SIGINT', () => {
    void bot.stop();
  });
  process.once('SIGTERM', () => {
    void bot.stop();
  });

  // Планировщик сразу проверяет просроченные напоминания, затем — каждые 15 секунд.
  const scheduler = startReminderScheduler(bot, reminders);

  try {
    await bot.start({
      onStart: (me) => {
        console.log(`Бот @${me.username} запущен`);
      },
    });
  } finally {
    scheduler.stop();
    db.close();
  }
}

await main();
