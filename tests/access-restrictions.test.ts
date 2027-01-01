import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ACCESS_BLOCKED_TEXT,
  ACCESS_GRANTED_TEXT,
  ACCESS_REJECTED_TEXT,
  ACCESS_RESTRICTED_TEXT,
  ADMIN_ONLY_TEXT,
  CANNOT_MODERATE_TEXT,
  REQUEST_ALREADY_DECIDED_TEXT,
  REQUEST_SENT_TEXT,
  STATUS_UNCHANGED_TEXT,
  WELCOME_TEXT,
} from '../src/bot/texts.ts';
import { sendDueReminders } from '../src/services/reminders.ts';
import {
  buttonsOf,
  clickButton,
  createTestBot,
  lastCallbackAnswer,
  lastEditedText,
  lastTextTo,
  sendMessage,
  textsTo,
  type TestBot,
  sentLists,
  sentMessages,
} from './helpers.ts';

const ADMIN = 1;
const USER = 2;

interface Scene {
  test: TestBot;
  advanceMinutes(minutes: number): void;
  now(): Date;
}

async function scene(run: (scene: Scene) => Promise<void>): Promise<void> {
  let current = new Date('2026-03-01T10:00:00.000Z').getTime();
  const now = () => new Date(current);
  const test = createTestBot({ adminUserId: ADMIN, users: [USER, 3], now });
  try {
    await run({
      test,
      now,
      advanceMinutes(minutes) {
        current += minutes * 60_000;
      },
    });
  } finally {
    test.close();
  }
}

const restrict = (test: TestBot) => clickButton(test.bot, ADMIN, `user:restrict:${USER}`);
const block = (test: TestBot) => clickButton(test.bot, ADMIN, `user:block:${USER}`);
const restore = (test: TestBot) => clickButton(test.bot, ADMIN, `user:restore:${USER}`);

function editedButtons(test: TestBot) {
  return buttonsOf(test.api.lastCall('editMessageText')?.payload);
}

describe('раздел «Пользователи»', () => {
  it('Список пользователей', () =>
    scene(async ({ test }) => {
      await sendMessage(test.bot, USER, '/list', { from: { first_name: 'Борис' } });
      await sendMessage(test.bot, ADMIN, '/admin', { from: { first_name: 'Анна' } });
      assert.ok(
        buttonsOf(sentMessages(test.api).at(-1)?.payload).some(
          (b) => b.callback_data === 'admin:users:0',
        ),
      );
      await restrict(test);

      await clickButton(test.bot, ADMIN, 'admin:users:0');
      const labels = editedButtons(test).map((b) => b.text);
      assert.ok(labels.includes('👁 Борис'), labels.join());
      assert.ok(labels.includes('👑 Test'), labels.join());
      assert.ok(labels.includes('✅ ID 3'), labels.join());

      await clickButton(test.bot, ADMIN, `admin:user:${USER}`);
      assert.match(lastEditedText(test.api), /Борис/);
      assert.match(lastEditedText(test.api), /Доступ ограничен/);
      const actions = editedButtons(test).map((b) => b.callback_data);
      assert.ok(actions.includes(`user:restore:${USER}`));
      assert.ok(actions.includes(`user:block:${USER}`));
      assert.ok(!actions.includes(`user:restrict:${USER}`));

      await clickButton(test.bot, ADMIN, `admin:user:${ADMIN}`);
      assert.ok(!editedButtons(test).some((b) => b.callback_data.startsWith('user:')));
    }));

  it('Раздел недоступен не администратору', () =>
    scene(async ({ test }) => {
      for (const data of ['admin:users:0', 'admin:user:3', 'user:block:3', 'user:restore:3']) {
        test.api.clear();
        await clickButton(test.bot, USER, data);
        assert.equal(lastCallbackAnswer(test.api).text, ADMIN_ONLY_TEXT, data);
        assert.equal(test.api.calls.length, 1, data);
      }
      assert.equal(test.accessRepo.getUser(3)?.access, 'full');
    }));

  it('Имя обновляется', () =>
    scene(async ({ test }) => {
      await sendMessage(test.bot, USER, '/list', { from: { first_name: 'Старое' } });
      await sendMessage(test.bot, USER, '/list', { from: { first_name: 'Новое', username: 'n' } });

      assert.equal(test.accessRepo.getUser(USER)?.name, 'Новое');
      assert.equal(test.accessRepo.getUser(USER)?.username, 'n');
    }));

  it('Администратора нельзя ограничить', () =>
    scene(async ({ test }) => {
      for (const action of ['restrict', 'block']) {
        await clickButton(test.bot, ADMIN, `user:${action}:${ADMIN}`);
        assert.equal(lastCallbackAnswer(test.api).text, CANNOT_MODERATE_TEXT);
      }
      assert.equal(test.accessRepo.getUser(ADMIN)?.access, 'full');

      await clickButton(test.bot, ADMIN, 'user:block:777');
      assert.equal(lastCallbackAnswer(test.api).text, CANNOT_MODERATE_TEXT);
      assert.equal(test.accessRepo.getUser(777), null);
    }));

  it('Сообщение об изменении статуса', () =>
    scene(async ({ test }) => {
      await restrict(test);
      await block(test);
      await restore(test);

      assert.deepEqual(textsTo(test.api, USER), [
        ACCESS_RESTRICTED_TEXT,
        ACCESS_BLOCKED_TEXT,
        ACCESS_GRANTED_TEXT,
      ]);
    }));

  it('Статус уже такой', () =>
    scene(async ({ test, advanceMinutes }) => {
      await restrict(test);
      advanceMinutes(5);
      test.api.clear();

      await restrict(test);
      assert.equal(lastCallbackAnswer(test.api).text, STATUS_UNCHANGED_TEXT);
      assert.deepEqual(textsTo(test.api, USER), []);

      await sendMessage(test.bot, USER, '/start');
      assert.equal(lastTextTo(test.api, USER), REQUEST_SENT_TEXT);
    }));
});

describe('ограничение доступа', () => {
  it('Ограниченный смотрит идеи', () =>
    scene(async ({ test }) => {
      const idea = test.ideas.create(USER, { title: 'Моя идея' });
      await restrict(test);

      await sendMessage(test.bot, USER, '/list');
      assert.ok(sentLists(test.api).at(-1)?.startsWith('<p>Ваши идеи (1)</p>'));
      await clickButton(test.bot, USER, `open:${idea.id}`);
      assert.match(lastEditedText(test.api), /Моя идея/);
    }));

  it('Ограниченный пытается изменить', () =>
    scene(async ({ test }) => {
      const idea = test.ideas.create(USER, { title: 'Моя идея' });
      await restrict(test);

      for (const text of ['/add', '/cancel', '/unknown', 'новая идея']) {
        await sendMessage(test.bot, USER, text);
        assert.equal(lastTextTo(test.api, USER), ACCESS_RESTRICTED_TEXT, text);
      }
      for (const data of [`status:${idea.id}:done`, `remind:${idea.id}`, 'add:skip']) {
        await clickButton(test.bot, USER, data);
        assert.equal(lastCallbackAnswer(test.api).text, ACCESS_RESTRICTED_TEXT, data);
      }

      assert.equal(test.ideas.listByOwner(USER).length, 1);
      assert.equal(test.ideas.getByIdForOwner(idea.id, USER)?.status, 'new');
    }));

  it('Недописанная идея', () =>
    scene(async ({ test }) => {
      await sendMessage(test.bot, USER, '/add');
      await sendMessage(test.bot, USER, 'Черновик');
      await restrict(test);
      await sendMessage(test.bot, USER, 'Описание');
      await clickButton(test.bot, USER, 'add:skip');
      await restore(test);
      await sendMessage(test.bot, USER, 'Описание');
      await clickButton(test.bot, USER, 'add:skip');

      assert.deepEqual(test.ideas.listByOwner(USER), []);
    }));

  it('сбрасывает ожидание срока напоминания', () =>
    scene(async ({ test }) => {
      const idea = test.ideas.create(USER, { title: 'Идея' });
      await clickButton(test.bot, USER, `remind:${idea.id}`);
      await restrict(test);
      await restore(test);
      await sendMessage(test.bot, USER, '2ч');

      assert.equal(test.reminders.getForIdea(idea.id, USER), null);
    }));
});

describe('блокировка', () => {
  it('Заблокированный пишет боту', () =>
    scene(async ({ test }) => {
      const idea = test.ideas.create(USER, { title: 'Моя идея' });
      await block(test);
      test.api.clear();

      for (const text of ['/list', '/help', '/add', '/admin', 'текст']) {
        await sendMessage(test.bot, USER, text);
        assert.equal(lastTextTo(test.api, USER), ACCESS_BLOCKED_TEXT, text);
      }
      for (const data of [`open:${idea.id}`, `status:${idea.id}:done`, 'admin:menu']) {
        await clickButton(test.bot, USER, data);
        assert.equal(lastCallbackAnswer(test.api).text, ACCESS_BLOCKED_TEXT, data);
      }
      assert.equal(test.api.callsOf('editMessageText').length, 0);
    }));

  it('Данные сохраняются', () =>
    scene(async ({ test }) => {
      const idea = test.ideas.create(USER, { title: 'Моя идея' });
      test.reminders.setForIdea(idea.id, USER, '2026-04-01T00:00:00.000Z');
      await block(test);
      await restore(test);

      await sendMessage(test.bot, USER, '/list');
      assert.ok(sentLists(test.api).at(-1)?.startsWith('<p>Ваши идеи (1)</p>'));
      assert.ok(test.reminders.getForIdea(idea.id, USER));
    }));
});

describe('запрос после ограничения или блокировки', () => {
  it('Запрос сразу после ограничения', () =>
    scene(async ({ test, advanceMinutes }) => {
      await restrict(test);
      advanceMinutes(1);
      await sendMessage(test.bot, USER, '/start');
      assert.match(lastTextTo(test.api, USER), /через 4 мин/);

      // Новый статус начинает паузу заново.
      await block(test);
      await sendMessage(test.bot, USER, '/start');
      assert.match(lastTextTo(test.api, USER), /через 5 мин/);
      assert.deepEqual(test.accessRepo.listPendingRequests(), []);
    }));

  it('Возврат доступа по запросу', () =>
    scene(async ({ test, advanceMinutes }) => {
      for (const punish of [restrict, block]) {
        await punish(test);
        advanceMinutes(5);
        await sendMessage(test.bot, USER, '/start');
        assert.equal(lastTextTo(test.api, USER), REQUEST_SENT_TEXT);
        const [request] = test.accessRepo.listPendingRequests();
        await clickButton(test.bot, ADMIN, `req:approve:${request.id}`);

        await sendMessage(test.bot, USER, '/start');
        assert.equal(lastTextTo(test.api, USER), WELCOME_TEXT);
      }
    }));

  it('Отказ оставляет статус', () =>
    scene(async ({ test, advanceMinutes }) => {
      await restrict(test);
      advanceMinutes(5);
      await sendMessage(test.bot, USER, '/start');
      const [request] = test.accessRepo.listPendingRequests();
      advanceMinutes(10);
      await clickButton(test.bot, ADMIN, `req:reject:${request.id}`);
      assert.equal(lastTextTo(test.api, USER), ACCESS_REJECTED_TEXT);
      assert.equal(test.accessRepo.getUser(USER)?.access, 'restricted');

      await sendMessage(test.bot, USER, '/start');
      assert.match(lastTextTo(test.api, USER), /через 5 мин/);
    }));

  it('Администратор видит статус в запросе', () =>
    scene(async ({ test, advanceMinutes }) => {
      await block(test);
      advanceMinutes(5);
      await sendMessage(test.bot, USER, '/start');
      assert.match(lastTextTo(test.api, ADMIN), /Заблокирован/);

      await sendMessage(test.bot, 300, '/start');
      assert.doesNotMatch(lastTextTo(test.api, ADMIN), /Статус/);
    }));

  it('Возврат закрывает запрос', () =>
    scene(async ({ test, advanceMinutes }) => {
      await restrict(test);
      advanceMinutes(5);
      await sendMessage(test.bot, USER, '/start');
      const [request] = test.accessRepo.listPendingRequests();

      await restore(test);
      assert.deepEqual(test.accessRepo.listPendingRequests(), []);

      await clickButton(test.bot, ADMIN, `req:reject:${request.id}`);
      assert.equal(lastCallbackAnswer(test.api).text, REQUEST_ALREADY_DECIDED_TEXT);
      assert.equal(test.accessRepo.getUser(USER)?.access, 'full');
    }));

  it('Ограничение и блокировка закрывают запрос', () =>
    scene(async ({ test, advanceMinutes }) => {
      await restrict(test);
      advanceMinutes(5);
      await sendMessage(test.bot, USER, '/start');
      const [request] = test.accessRepo.listPendingRequests();

      await block(test);
      assert.deepEqual(test.accessRepo.listPendingRequests(), []);

      // Старая кнопка не отменяет блокировку, а пауза идёт от неё.
      await clickButton(test.bot, ADMIN, `req:approve:${request.id}`);
      assert.equal(lastCallbackAnswer(test.api).text, REQUEST_ALREADY_DECIDED_TEXT);
      assert.equal(test.accessRepo.getUser(USER)?.access, 'blocked');
      await sendMessage(test.bot, USER, '/start');
      assert.match(lastTextTo(test.api, USER), /через 5 мин/);
    }));

  it('одобрение не возвращает старое имя', () =>
    scene(async ({ test, advanceMinutes }) => {
      await restrict(test);
      advanceMinutes(5);
      await sendMessage(test.bot, USER, '/start', { from: { first_name: 'Старое' } });
      await sendMessage(test.bot, USER, '/list', { from: { first_name: 'Новое' } });
      const [request] = test.accessRepo.listPendingRequests();
      await clickButton(test.bot, ADMIN, `req:approve:${request.id}`);

      assert.equal(test.accessRepo.getUser(USER)?.name, 'Новое');
    }));

  it('назначение главным администратором возвращает полный доступ', () =>
    scene(async ({ test }) => {
      await block(test);
      test.accessRepo.setMainAdmin(USER);
      assert.equal(test.accessRepo.getUser(USER)?.access, 'full');
    }));
});

describe('напоминания', () => {
  it('Напоминание при ограничении и блокировке', () =>
    scene(async ({ test, now, advanceMinutes }) => {
      const idea = test.ideas.create(USER, { title: 'Идея' });
      test.reminders.setForIdea(idea.id, USER, '2026-03-01T10:01:00.000Z');
      advanceMinutes(10);

      for (const punish of [restrict, block]) {
        await punish(test);
        assert.deepEqual(await sendDueReminders(test.bot, test.reminders, now()), {
          sent: 0,
          failed: 0,
        });
      }

      await restore(test);
      assert.deepEqual(await sendDueReminders(test.bot, test.reminders, now()), {
        sent: 1,
        failed: 0,
      });
    }));
});
