export interface AppConfig {
  botToken: string;
  adminUserId: number;
  dbPath: string;
}

export const DEFAULT_DB_PATH = 'data/ideas.db';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/**
 * Читает и валидирует переменные окружения приложения.
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const botToken = (env.BOT_TOKEN ?? '').trim();
  if (botToken === '') {
    throw new ConfigError(
      'BOT_TOKEN не задан. Укажите токен бота от @BotFather в переменной окружения BOT_TOKEN (или в файле .env).',
    );
  }

  const adminUserId = parseAdminUserId(env.ADMIN_USER_ID);

  const dbPath = (env.DB_PATH ?? '').trim() || DEFAULT_DB_PATH;

  return { botToken, adminUserId, dbPath };
}

const ADMIN_USER_ID_HINT =
  'В файле .env нужна строка ADMIN_USER_ID=<ваш числовой Telegram ID>. Добавьте или исправьте её и запустите бота снова.';

function parseAdminUserId(raw: string | undefined): number {
  const value = (raw ?? '').trim();
  if (value === '') {
    throw new ConfigError(`ADMIN_USER_ID не задан. ${ADMIN_USER_ID_HINT}`);
  }

  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id <= 0) {
    throw new ConfigError(
      `ADMIN_USER_ID: нужен один числовой Telegram ID. ${ADMIN_USER_ID_HINT}`,
    );
  }
  return id;
}
