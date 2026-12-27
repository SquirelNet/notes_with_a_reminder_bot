import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ConfigError,
  DEFAULT_DB_PATH,
  loadConfig,
  parseAllowedUserIds,
} from '../src/config.ts';

describe('loadConfig', () => {
  it('читает токен, список ID и путь к БД из окружения', () => {
    const config = loadConfig({
      BOT_TOKEN: '  123456:TEST-token  ',
      ALLOWED_USER_IDS: '111, 222',
      DB_PATH: 'tmp/test.db',
    });

    assert.deepEqual(config, {
      botToken: '123456:TEST-token',
      allowedUserIds: [111, 222],
      dbPath: 'tmp/test.db',
    });
  });

  it('подставляет путь к БД по умолчанию, если DB_PATH не задан или пуст', () => {
    assert.equal(loadConfig({ BOT_TOKEN: 'token' }).dbPath, DEFAULT_DB_PATH);
    assert.equal(loadConfig({ BOT_TOKEN: 'token', DB_PATH: '   ' }).dbPath, DEFAULT_DB_PATH);
  });

  it('считает пустой ALLOWED_USER_IDS незаданным списком', () => {
    assert.deepEqual(loadConfig({ BOT_TOKEN: 'token' }).allowedUserIds, []);
    assert.deepEqual(loadConfig({ BOT_TOKEN: 'token', ALLOWED_USER_IDS: '  ' }).allowedUserIds, []);
  });

  it('падает с понятной ошибкой, если BOT_TOKEN не задан', () => {
    assert.throws(() => loadConfig({}), (error: unknown) => {
      assert.ok(error instanceof ConfigError);
      assert.match(error.message, /BOT_TOKEN/);
      return true;
    });
  });

  it('падает с понятной ошибкой, если BOT_TOKEN пустой', () => {
    assert.throws(() => loadConfig({ BOT_TOKEN: '   ' }), /BOT_TOKEN/);
  });

  it('в production требует явно задать ALLOWED_USER_IDS', () => {
    assert.throws(
      () => loadConfig({ BOT_TOKEN: 'token', NODE_ENV: 'production' }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigError);
        assert.match(error.message, /ALLOWED_USER_IDS/);
        return true;
      },
    );
    assert.throws(
      () => loadConfig({ BOT_TOKEN: 'token', NODE_ENV: 'production', ALLOWED_USER_IDS: ' , ' }),
      /ALLOWED_USER_IDS/,
    );
    assert.deepEqual(
      loadConfig({ BOT_TOKEN: 'token', NODE_ENV: 'production', ALLOWED_USER_IDS: '111' }).allowedUserIds,
      [111],
    );
  });

  it('вне production разрешает пустой ALLOWED_USER_IDS (захват владельца первым /start)', () => {
    assert.deepEqual(loadConfig({ BOT_TOKEN: 'token', NODE_ENV: 'development' }).allowedUserIds, []);
  });
});

describe('parseAllowedUserIds', () => {
  it('разбирает CSV с пробелами и убирает дубликаты', () => {
    assert.deepEqual(parseAllowedUserIds(' 10, 20 ,10,30 '), [10, 20, 30]);
  });

  it('возвращает пустой список для пустого значения', () => {
    assert.deepEqual(parseAllowedUserIds(undefined), []);
    assert.deepEqual(parseAllowedUserIds(''), []);
    assert.deepEqual(parseAllowedUserIds(' , '), []);
  });

  it('отклоняет нечисловые значения', () => {
    assert.throws(() => parseAllowedUserIds('123,abc'), (error: unknown) => {
      assert.ok(error instanceof ConfigError);
      assert.match(error.message, /ALLOWED_USER_IDS/);
      assert.match(error.message, /abc/);
      return true;
    });
    assert.throws(() => parseAllowedUserIds('12.5'), /ALLOWED_USER_IDS/);
  });

  it('отклоняет ноль и отрицательные ID', () => {
    assert.throws(() => parseAllowedUserIds('0'), /ALLOWED_USER_IDS/);
    assert.throws(() => parseAllowedUserIds('-5'), /ALLOWED_USER_IDS/);
  });

  it('отклоняет слишком большие числа вне безопасного диапазона', () => {
    assert.throws(() => parseAllowedUserIds('99999999999999999999'), /ALLOWED_USER_IDS/);
  });
});
