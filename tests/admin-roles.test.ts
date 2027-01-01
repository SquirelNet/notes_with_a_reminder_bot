import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import {
  ADMIN_GRANTED_TEXT,
  ADMIN_MENU_TEXT,
  ADMIN_ONLY_TEXT,
  ADMIN_REVOKED_TEXT,
  CANNOT_CHANGE_ROLE_TEXT,
  CANNOT_MODERATE_TEXT,
  EMPTY_LIST_TEXT,
  MAIN_ADMIN_ONLY_TEXT,
  REQUEST_ALREADY_DECIDED_TEXT,
  roleUnchangedText,
} from '../src/bot/texts.ts';
import {
  buttonsOf,
  clickButton,
  createTestBot,
  lastCallbackAnswer,
  lastTextTo,
  sendMessage,
  textsTo,
  type CreateTestBotOptions,
  type TestBot,
  sentMessages,
} from './helpers.ts';

const MAIN = 1;
const HELPER = 2;
const USER = 3;
const STRANGER = 300;

async function withBot(
  run: (test: TestBot) => Promise<void>,
  options: CreateTestBotOptions = {},
): Promise<void> {
  const test = createTestBot({ adminUserId: MAIN, users: [HELPER, USER], ...options });
  try {
    await run(test);
  } finally {
    test.close();
  }
}

const grant = (test: TestBot, userId = HELPER) =>
  clickButton(test.bot, MAIN, `role:grant:${userId}`);
const revoke = (test: TestBot, userId = HELPER) =>
  clickButton(test.bot, MAIN, `role:revoke:${userId}`);

function editedCallbacks(test: TestBot): string[] {
  return buttonsOf(test.api.lastCall('editMessageText')?.payload).map((b) => b.callback_data);
}

async function menuCallbacks(test: TestBot, userId: number): Promise<string[]> {
  await sendMessage(test.bot, userId, '/admin');
  return buttonsOf(sentMessages(test.api).at(-1)?.payload).map((b) => b.callback_data);
}

describe('раздел «Администраторы»', () => {
  it('Список администраторов', () =>
    withBot(async (test) => {
      assert.ok((await menuCallbacks(test, MAIN)).includes('role:list:0'));
      await clickButton(test.bot, MAIN, 'user:block:3');

      await clickButton(test.bot, MAIN, 'role:list:0');
      assert.ok(editedCallbacks(test).includes(`role:show:${MAIN}`));
      assert.ok(editedCallbacks(test).includes('role:candidates:0'));

      // Заблокированного и самого главного среди кандидатов нет.
      await clickButton(test.bot, MAIN, 'role:candidates:0');
      assert.deepEqual(
        editedCallbacks(test).filter((data) => data.startsWith('role:show:')),
        [`role:show:${HELPER}`],
      );

      await clickButton(test.bot, MAIN, `role:show:${HELPER}`);
      assert.ok(editedCallbacks(test).includes(`role:grant:${HELPER}`));
      await grant(test);
      assert.ok(editedCallbacks(test).includes(`role:revoke:${HELPER}`));

      await clickButton(test.bot, MAIN, `role:show:${MAIN}`);
      assert.ok(!editedCallbacks(test).some((data) => /role:(grant|revoke)/.test(data)));
    }));

  it('Раздел только для главного', () =>
    withBot(async (test) => {
      await grant(test);

      const menu = await menuCallbacks(test, HELPER);
      assert.ok(menu.includes('admin:requests:0'));
      assert.ok(!menu.some((data) => data.startsWith('role:')));

      for (const [userId, refusal] of [
        [HELPER, MAIN_ADMIN_ONLY_TEXT],
        [USER, ADMIN_ONLY_TEXT],
      ] as const) {
        for (const data of [
          'role:list:0',
          'role:candidates:0',
          `role:show:${USER}`,
          `role:grant:${USER}`,
          `role:revoke:${HELPER}`,
        ]) {
          test.api.clear();
          await clickButton(test.bot, userId, data);
          assert.equal(lastCallbackAnswer(test.api).text, refusal, data);
          assert.equal(test.api.calls.length, 1, data);
        }
      }
      assert.deepEqual(test.accessRepo.listAdminIds(), [MAIN, HELPER]);
    }));
});

describe('назначение администратора', () => {
  it('Человека назначили', () =>
    withBot(async (test) => {
      await grant(test);
      assert.equal(lastTextTo(test.api, HELPER), ADMIN_GRANTED_TEXT);

      await sendMessage(test.bot, HELPER, '/admin');
      assert.equal(lastTextTo(test.api, HELPER), ADMIN_MENU_TEXT);

      await sendMessage(test.bot, STRANGER, '/start');
      assert.match(lastTextTo(test.api, MAIN), /Запрос доступа/);
      assert.match(lastTextTo(test.api, HELPER), /Запрос доступа/);
      const [request] = test.accessRepo.listPendingRequests();
      await clickButton(test.bot, HELPER, `req:approve:${request.id}`);
      assert.equal(test.accessRepo.isUser(STRANGER), true);
    }));

  it('Назначить нельзя', () =>
    withBot(async (test) => {
      await clickButton(test.bot, MAIN, `user:restrict:${USER}`);
      await grant(test, HELPER);
      test.api.clear();

      for (const [userId, refusal] of [
        [USER, CANNOT_CHANGE_ROLE_TEXT],
        [HELPER, roleUnchangedText(true)],
        [MAIN, CANNOT_CHANGE_ROLE_TEXT],
        [777, CANNOT_CHANGE_ROLE_TEXT],
      ] as const) {
        await grant(test, userId);
        assert.equal(lastCallbackAnswer(test.api).text, refusal, String(userId));
      }
      assert.deepEqual(test.accessRepo.listAdminIds(), [MAIN, HELPER]);
      assert.deepEqual(textsTo(test.api, HELPER), []);
    }));

  it('Права переживают перезапуск', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idea-bot-roles-'));
    const dbPath = join(dir, 'ideas.db');
    try {
      await withBot((test) => grant(test), { dbPath });
      await withBot(
        async (test) => assert.deepEqual(test.accessRepo.listAdminIds(), [MAIN, HELPER]),
        { dbPath },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Первый ответивший решает', () =>
    withBot(async (test) => {
      await grant(test);
      await sendMessage(test.bot, STRANGER, '/start');
      const [request] = test.accessRepo.listPendingRequests();

      await clickButton(test.bot, HELPER, `req:reject:${request.id}`);
      await clickButton(test.bot, MAIN, `req:approve:${request.id}`);

      assert.equal(lastCallbackAnswer(test.api).text, REQUEST_ALREADY_DECIDED_TEXT);
      assert.equal(test.accessRepo.isUser(STRANGER), false);
    }));

  it('администратор не может ограничить другого администратора и главного', () =>
    withBot(async (test) => {
      await grant(test, HELPER);
      await grant(test, USER);

      for (const target of [MAIN, USER, HELPER]) {
        await clickButton(test.bot, HELPER, `user:block:${target}`);
        assert.equal(lastCallbackAnswer(test.api).text, CANNOT_MODERATE_TEXT);
        assert.equal(test.accessRepo.isUser(target), true);
      }
    }));
});

describe('снятие администратора', () => {
  it('Администратора сняли', () =>
    withBot(async (test) => {
      await grant(test);
      await revoke(test);
      assert.equal(lastTextTo(test.api, HELPER), ADMIN_REVOKED_TEXT);

      await sendMessage(test.bot, HELPER, '/admin');
      assert.equal(lastTextTo(test.api, HELPER), ADMIN_ONLY_TEXT);
      await sendMessage(test.bot, HELPER, '/list');
      assert.equal(lastTextTo(test.api, HELPER), EMPTY_LIST_TEXT);

      test.api.clear();
      await sendMessage(test.bot, STRANGER, '/start');
      assert.deepEqual(textsTo(test.api, HELPER), []);
      assert.equal(textsTo(test.api, MAIN).length, 1);
    }));

  it('Старые кнопки снятого', () =>
    withBot(async (test) => {
      await grant(test);
      await sendMessage(test.bot, STRANGER, '/start');
      const [request] = test.accessRepo.listPendingRequests();
      await revoke(test);

      for (const decision of ['approve', 'reject']) {
        await clickButton(test.bot, HELPER, `req:${decision}:${request.id}`);
        assert.equal(lastCallbackAnswer(test.api).text, ADMIN_ONLY_TEXT);
      }
      assert.equal(test.accessRepo.listPendingRequests().length, 1);
    }));

  it('Главного снять нельзя', () =>
    withBot(async (test) => {
      await revoke(test, MAIN);

      assert.equal(lastCallbackAnswer(test.api).text, CANNOT_CHANGE_ROLE_TEXT);
      assert.equal(test.accessRepo.getMainAdmin(), MAIN);
      assert.deepEqual(test.accessRepo.listAdminIds(), [MAIN]);
    }));

  it('Назначенный стал главным, а затем сменён', () =>
    withBot(async (test) => {
      await grant(test);
      test.accessRepo.setMainAdmin(HELPER);
      assert.deepEqual(test.accessRepo.listAdminIds(), [HELPER]);

      test.accessRepo.setMainAdmin(USER);

      assert.deepEqual(test.accessRepo.listAdminIds(), [USER]);
      assert.equal(test.accessRepo.isUser(HELPER), true);
    }));
});
