export interface AppConfig {
  botToken: string;
  allowedUserIds: number[];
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

  const allowedUserIds = parseAllowedUserIds(env.ALLOWED_USER_IDS);
  const isProduction = (env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  if (isProduction && allowedUserIds.length === 0) {
    throw new ConfigError(
      'ALLOWED_USER_IDS не задан. При NODE_ENV=production укажите Telegram ID разрешённых пользователей, иначе владельцем бота мог бы стать любой первый написавший.',
    );
  }

  const dbPath = (env.DB_PATH ?? '').trim() || DEFAULT_DB_PATH;

  return { botToken, allowedUserIds, dbPath };
}

/**
 * Разбирает CSV-список числовых Telegram ID. Пустое значение означает «список не задан».
 */
export function parseAllowedUserIds(raw: string | undefined): number[] {
  if (raw === undefined) return [];
  const trimmed = raw.trim();
  if (trimmed === '') return [];

  const ids: number[] = [];
  for (const part of trimmed.split(',')) {
    const token = part.trim();
    if (token === '') continue;
    if (!/^\d+$/.test(token)) {
      throw new ConfigError(
        `ALLOWED_USER_IDS: «${token}» не является числовым Telegram ID. Укажите ID через запятую, например: 123456789,987654321.`,
      );
    }
    const id = Number(token);
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new ConfigError(`ALLOWED_USER_IDS: «${token}» не является положительным Telegram ID.`);
    }
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}
