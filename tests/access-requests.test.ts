import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import {
  ACCESS_DENIED_TEXT,
  ACCESS_GRANTED_TEXT,
  ACCESS_REJECTED_TEXT,
  ADMIN_ONLY_TEXT,
  ADMIN_PRIVATE_ONLY_TEXT,
  REQUEST_ALREADY_DECIDED_TEXT,
  REQUEST_PENDING_TEXT,
  REQUEST_PRIVATE_ONLY_TEXT,
  REQUEST_SENT_TEXT,
  WELCOME_TEXT,
} from '../src/bot/texts.ts';
import {
  buttonsOf,
  clickButton,
  createTestBot,
  lastCallbackAnswer,
  lastEditedText,
  lastTextTo,
  sendMessage,
  silenceErrors,
  textsTo,
  type CreateTestBotOptions,
  type TestBot,
  sentMessages,
} from './helpers.ts';

const ADMIN = 1;
const STRANGER = 300;

async function withBot(
  run: (test: TestBot) => Promise<void>,
  options: CreateTestBotOptions = {},
): Promise<void> {
  const test = createTestBot({ adminUserId: ADMIN, ...options });
  try {
    await run(test);
  } finally {
    test.close();
  }
}

function clock(startIso = '2026-03-01T10:00:00.000Z') {
  let current = new Date(startIso).getTime();
  return {
    now: () => new Date(current),
    advanceMinutes(minutes: number) {
      current += minutes * 60_000;
    },
  };
}

function pendingId(test: TestBot, userId = STRANGER): number {
  const request = test.accessRepo.listPendingRequests().find((item) => item.telegramId === userId);
  assert.ok(request, 'ожидался запрос без решения');
  return request.id;
}

describe('запрос доступа', () => {
  it('Новый человек запрашивает доступ', () =>
    withBot(async (test) => {
      await sendMessage(test.bot, STRANGER, '/start');

      assert.equal(lastTextTo(test.api, STRANGER), REQUEST_SENT_TEXT);
      assert.equal(test.accessRepo.listPendingRequests().length, 1);
      assert.equal(test.accessRepo.isUser(STRANGER), false);
    }));

  it('Повторный запрос до решения', () =>
    withBot(async (test) => {
      await sendMessage(test.bot, STRANGER, '/start');
      test.api.clear();

      await sendMessage(test.bot, STRANGER, '/start');

      assert.equal(lastTextTo(test.api, STRANGER), REQUEST_PENDING_TEXT);
      assert.equal(test.accessRepo.listPendingRequests().length, 1);
      assert.deepEqual(textsTo(test.api, ADMIN), []);
    }));

  it('Запрос переживает перезапуск', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idea-bot-requests-'));
    const dbPath = join(dir, 'ideas.db');
    try {
      await withBot((test) => sendMessage(test.bot, STRANGER, '/start'), { dbPath });
      await withBot(
        async (test) => {
          await clickButton(test.bot, ADMIN, `req:approve:${pendingId(test)}`);
          assert.equal(test.accessRepo.isUser(STRANGER), true);
        },
        { dbPath },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Запрос из группы не создаётся', () =>
    withBot(async (test) => {
      await sendMessage(test.bot, STRANGER, '/start', { chatId: -500, chatType: 'group' });

      assert.equal(lastTextTo(test.api, -500), REQUEST_PRIVATE_ONLY_TEXT);
      assert.deepEqual(test.accessRepo.listPendingRequests(), []);
    }));

  it('закрывает запрос человека, которого назначили главным администратором', () =>
    withBot(async (test) => {
      await sendMessage(test.bot, STRANGER, '/start');

      test.accessRepo.setMainAdmin(STRANGER);

      assert.deepEqual(test.accessRepo.listPendingRequests(), []);
    }));

  it('не отвечает на служебные обновления от постороннего', () =>
    withBot(async (test) => {
      const user = { id: STRANGER, is_bot: false, first_name: 'Test' };
      const botUser = test.bot.botInfo;
      await test.bot.handleUpdate({
        update_id: 9_000_001,
        my_chat_member: {
          chat: { id: STRANGER, type: 'private', first_name: 'Test' },
          from: user,
          date: 0,
          old_chat_member: { user: botUser, status: 'member' },
          new_chat_member: { user: botUser, status: 'kicked', until_date: 0 },
        },
      });

      assert.deepEqual(test.api.calls, []);
    }));
});

describe('уведомление администраторов', () => {
  it('Администратор получает запрос', () =>
    withBot(async (test) => {
      await sendMessage(test.bot, STRANGER, '/start', {
        from: { first_name: 'Анна', last_name: 'Петрова\nID: 1', username: 'anna_p' },
      });

      const text = lastTextTo(test.api, ADMIN);
      // Перенос строки в имени не должен подделывать поля сообщения.
      assert.match(text, /Имя: Анна Петрова ID: 1\n/);
      assert.match(text, /@anna_p/);
      assert.match(text, /ID: 300/);
      const id = pendingId(test);
      assert.deepEqual(
        buttonsOf(sentMessages(test.api)[0].payload).map((b) => b.callback_data),
        [`req:approve:${id}`, `req:reject:${id}`],
      );
    }));

  it('Сообщение администратору не доставлено', () =>
    withBot(async (test) => {
      test.api.failSendTo(ADMIN);

      await silenceErrors(() => sendMessage(test.bot, STRANGER, '/start'));
      assert.equal(lastTextTo(test.api, STRANGER), REQUEST_SENT_TEXT);

      await clickButton(test.bot, ADMIN, 'admin:requests:0');
      assert.ok(
        buttonsOf(test.api.lastCall('editMessageText')?.payload).some(
          (b) => b.callback_data === `admin:request:${pendingId(test)}`,
        ),
      );
    }));
});

describe('решение по запросу', () => {
  it('Запрос одобрен', () =>
    withBot(async (test) => {
      await sendMessage(test.bot, STRANGER, '/start');

      await clickButton(test.bot, ADMIN, `req:approve:${pendingId(test)}`);
      assert.equal(lastTextTo(test.api, STRANGER), ACCESS_GRANTED_TEXT);
      assert.match(lastEditedText(test.api), /Одобрен/);

      await sendMessage(test.bot, STRANGER, '/start');
      assert.equal(lastTextTo(test.api, STRANGER), WELCOME_TEXT);
    }));

  it('Запрос отклонён', () =>
    withBot(async (test) => {
      await sendMessage(test.bot, STRANGER, '/start');

      await clickButton(test.bot, ADMIN, `req:reject:${pendingId(test)}`);
      assert.equal(lastTextTo(test.api, STRANGER), ACCESS_REJECTED_TEXT);
      assert.match(lastEditedText(test.api), /Отклон/);

      await sendMessage(test.bot, STRANGER, '/list');
      assert.equal(lastTextTo(test.api, STRANGER), ACCESS_DENIED_TEXT);
    }));

  it('Повторное решение', () =>
    withBot(async (test) => {
      await sendMessage(test.bot, STRANGER, '/start');
      const id = pendingId(test);
      await clickButton(test.bot, ADMIN, `req:approve:${id}`);
      test.api.clear();

      await clickButton(test.bot, ADMIN, `req:reject:${id}`);

      assert.equal(lastCallbackAnswer(test.api).text, REQUEST_ALREADY_DECIDED_TEXT);
      assert.equal(test.accessRepo.isUser(STRANGER), true);
      assert.deepEqual(textsTo(test.api, STRANGER), []);
    }));

  it('Результат не доставлен человеку', () =>
    withBot(async (test) => {
      await sendMessage(test.bot, STRANGER, '/start');
      test.api.failSendTo(STRANGER);

      await silenceErrors(() =>
        clickButton(test.bot, ADMIN, `req:approve:${pendingId(test)}`),
      );

      assert.equal(test.accessRepo.isUser(STRANGER), true);
      assert.match(lastEditedText(test.api), /не доставлено/);
    }));
});

describe('давнее нажатие', () => {
  it('Результат виден, даже если ответ на нажатие отклонён', () =>
    withBot(async (test) => {
      await sendMessage(test.bot, STRANGER, '/start');
      test.api.failCallbackAnswers();

      await silenceErrors(() => clickButton(test.bot, ADMIN, `req:approve:${pendingId(test)}`));

      assert.equal(test.accessRepo.isUser(STRANGER), true);
      assert.equal(lastTextTo(test.api, STRANGER), ACCESS_GRANTED_TEXT);
      assert.match(lastEditedText(test.api), /Одобрен/);
    }));
});

describe('пауза после отказа', () => {
  it('Запрос раньше срока', async () => {
    const time = clock();
    await withBot(
      async (test) => {
        await sendMessage(test.bot, STRANGER, '/start');
        await clickButton(test.bot, ADMIN, `req:reject:${pendingId(test)}`);

        time.advanceMinutes(1.5);
        await sendMessage(test.bot, STRANGER, '/start');

        assert.match(lastTextTo(test.api, STRANGER), /через 4 мин/);
        assert.deepEqual(test.accessRepo.listPendingRequests(), []);
      },
      { now: time.now },
    );
  });

  it('Запрос после паузы', async () => {
    const time = clock();
    await withBot(
      async (test) => {
        await sendMessage(test.bot, STRANGER, '/start');
        await clickButton(test.bot, ADMIN, `req:reject:${pendingId(test)}`);

        time.advanceMinutes(5);
        await sendMessage(test.bot, STRANGER, '/start');

        assert.equal(lastTextTo(test.api, STRANGER), REQUEST_SENT_TEXT);
        assert.equal(test.accessRepo.listPendingRequests().length, 1);
      },
      { now: time.now },
    );
  });

  it('с нулевой паузой запрос можно повторить сразу', () =>
    withBot(
      async (test) => {
        await sendMessage(test.bot, STRANGER, '/start');
        await clickButton(test.bot, ADMIN, `req:reject:${pendingId(test)}`);
        await sendMessage(test.bot, STRANGER, '/start');

        assert.equal(lastTextTo(test.api, STRANGER), REQUEST_SENT_TEXT);
      },
      { cooldownMinutes: 0 },
    ));
});

describe('меню /admin', () => {
  it('Раздел «Запросы»', () =>
    withBot(async (test) => {
      await sendMessage(test.bot, STRANGER, '/start');
      const id = pendingId(test);

      await sendMessage(test.bot, ADMIN, '/admin');
      const menu = buttonsOf(sentMessages(test.api).at(-1)?.payload);
      assert.ok(menu.some((b) => b.callback_data === 'admin:requests:0' && /1/.test(b.text)));

      await clickButton(test.bot, ADMIN, 'admin:requests:0');
      await clickButton(test.bot, ADMIN, `admin:request:${id}`);
      const card = buttonsOf(test.api.lastCall('editMessageText')?.payload);
      assert.ok(card.some((b) => b.callback_data === `req:approve:${id}`));
      assert.ok(card.some((b) => b.callback_data === `req:reject:${id}`));

      await clickButton(test.bot, ADMIN, `req:reject:${id}`);
      await clickButton(test.bot, ADMIN, 'admin:requests:0');
      assert.match(lastEditedText(test.api), /нет/i);
    }));

  it('Запросов больше страницы', () =>
    withBot(async (test) => {
      for (let userId = 301; userId <= 325; userId += 1) {
        await sendMessage(test.bot, userId, '/start');
      }

      const seen = new Set<string>();
      for (let page = 0; page < 3; page += 1) {
        await clickButton(test.bot, ADMIN, `admin:requests:${page}`);
        const buttons = buttonsOf(test.api.lastCall('editMessageText')?.payload);
        for (const { callback_data: data } of buttons) {
          if (data.startsWith('admin:request:')) seen.add(data);
        }
        assert.equal(
          buttons.some((b) => b.callback_data === `admin:requests:${page + 1}`),
          page < 2,
        );
      }
      assert.equal(seen.size, 25);

      // Страница за пределами списка показывает последнюю.
      await clickButton(test.bot, ADMIN, 'admin:requests:99');
      assert.ok(
        buttonsOf(test.api.lastCall('editMessageText')?.payload).some((b) =>
          b.callback_data.startsWith('admin:request:'),
        ),
      );
    }));

  it('Меню недоступно не администратору', () =>
    withBot(
      async (test) => {
        await sendMessage(test.bot, STRANGER, '/start');
        const id = pendingId(test);

        for (const [userId, refusal] of [
          [2, ADMIN_ONLY_TEXT],
          [400, ACCESS_DENIED_TEXT],
        ] as const) {
          await sendMessage(test.bot, userId, '/admin');
          assert.equal(lastTextTo(test.api, userId), refusal);

          for (const data of [
            'admin:menu',
            'admin:requests:0',
            `admin:request:${id}`,
            `req:approve:${id}`,
            `req:reject:${id}`,
          ]) {
            test.api.clear();
            await clickButton(test.bot, userId, data);
            assert.equal(lastCallbackAnswer(test.api).text, refusal, data);
            assert.equal(test.api.calls.length, 1, data);
          }
        }
        assert.equal(pendingId(test), id);
      },
      { users: [2] },
    ));

  it('Меню в группе', () =>
    withBot(async (test) => {
      await sendMessage(test.bot, STRANGER, '/start');

      await sendMessage(test.bot, ADMIN, '/admin', { chatId: -500, chatType: 'group' });

      assert.deepEqual(textsTo(test.api, -500), [ADMIN_PRIVATE_ONLY_TEXT]);
    }));

  it('сбрасывает незавершённый ввод идеи', () =>
    withBot(async (test) => {
      await sendMessage(test.bot, ADMIN, '/add');
      await sendMessage(test.bot, ADMIN, '/admin');
      await sendMessage(test.bot, ADMIN, 'Не идея');

      assert.deepEqual(test.ideas.listByOwner(ADMIN), []);
    }));

  it('отвечает на повреждённые данные кнопок', () =>
    withBot(async (test) => {
      for (const data of ['admin:oops', 'admin:request:abc', 'req:approve:0', 'req:nope:1']) {
        test.api.clear();
        await clickButton(test.bot, ADMIN, data);
        assert.equal(test.api.callsOf('answerCallbackQuery').length, 1, data);
      }
    }));
});
