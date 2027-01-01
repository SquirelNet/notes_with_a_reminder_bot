import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ConfigError,
  DEFAULT_ACCESS_REQUEST_COOLDOWN_MINUTES,
  DEFAULT_DB_PATH,
  loadConfig,
} from '../src/config.ts';

const REQUIRED = { BOT_TOKEN: 'token', ADMIN_USER_ID: '111' };

function assertConfigError(env: Record<string, string>, patterns: RegExp[]): void {
  assert.throws(
    () => loadConfig(env),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError);
      for (const pattern of patterns) assert.match(error.message, pattern);
      return true;
    },
  );
}

/** Сообщение должно называть файл, нужную строку и повторный запуск. */
const HOW_TO_FIX = [/\.env/, /ADMIN_USER_ID=<ваш числовой Telegram ID>/, /запустите бота снова/];

describe('loadConfig', () => {
  it('читает токен, ID главного администратора и путь к БД из окружения', () => {
    const config = loadConfig({
      BOT_TOKEN: '  123456:TEST-token  ',
      ADMIN_USER_ID: ' 111 ',
      DB_PATH: 'tmp/test.db',
    });

    assert.deepEqual(config, {
      botToken: '123456:TEST-token',
      adminUserId: 111,
      dbPath: 'tmp/test.db',
      accessRequestCooldownMinutes: DEFAULT_ACCESS_REQUEST_COOLDOWN_MINUTES,
    });
  });

  it('Настройка паузы', () => {
    const cooldown = (value: string) =>
      loadConfig({ ...REQUIRED, ACCESS_REQUEST_COOLDOWN_MINUTES: value })
        .accessRequestCooldownMinutes;

    assert.equal(loadConfig(REQUIRED).accessRequestCooldownMinutes, 5);
    assert.equal(cooldown('  '), 5);
    assert.equal(cooldown(' 30 '), 30);
    assert.equal(cooldown('0'), 0);
    for (const value of ['abc', '-1', '1.5', '99999999999999999999']) {
      assertConfigError({ ...REQUIRED, ACCESS_REQUEST_COOLDOWN_MINUTES: value }, [
        /ACCESS_REQUEST_COOLDOWN_MINUTES/,
        /\.env/,
      ]);
    }
  });

  it('подставляет путь к БД по умолчанию, если DB_PATH не задан или пуст', () => {
    assert.equal(loadConfig(REQUIRED).dbPath, DEFAULT_DB_PATH);
    assert.equal(loadConfig({ ...REQUIRED, DB_PATH: '   ' }).dbPath, DEFAULT_DB_PATH);
  });

  it('падает с понятной ошибкой, если BOT_TOKEN не задан или пуст', () => {
    assertConfigError({ ADMIN_USER_ID: '111' }, [/BOT_TOKEN/]);
    assertConfigError({ ...REQUIRED, BOT_TOKEN: '   ' }, [/BOT_TOKEN/]);
  });

  it('Настройка не задана', () => {
    assertConfigError({ BOT_TOKEN: 'token' }, HOW_TO_FIX);
    assertConfigError({ BOT_TOKEN: 'token', ADMIN_USER_ID: '  ' }, HOW_TO_FIX);
  });

  it('Неверное значение настройки', () => {
    for (const value of ['abc', '12.5', '1e3', '0', '-5', '99999999999999999999', '1,2', '1 2']) {
      assertConfigError({ BOT_TOKEN: 'token', ADMIN_USER_ID: value }, [
        /один числовой Telegram ID/,
        ...HOW_TO_FIX,
      ]);
    }
  });
});
