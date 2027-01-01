import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { EMPTY_LIST_TEXT } from '../src/bot/texts.ts';
import { LIST_MAX_HTML_BYTES, LIST_MAX_TEXT_LENGTH, formatCard } from '../src/bot/views.ts';
import {
  clickButton,
  createTestBot,
  lastEditedText,
  lastSentText,
  listItems,
  sendMessage,
  sentLists,
  type TestBot,
} from './helpers.ts';

async function withBot(run: (test: TestBot) => Promise<void>): Promise<void> {
  const test = createTestBot({ users: [1] });
  try {
    await run(test);
  } finally {
    test.close();
  }
}

async function requestList(test: TestBot): Promise<string[]> {
  test.api.clear();
  await sendMessage(test.bot, 1, '/list');
  return sentLists(test.api);
}

describe('Просмотр списка идей', () => {
  it('Список с идеями', () =>
    withBot(async (test) => {
      const first = test.ideas.create(1, { title: 'Первая' });
      const second = test.ideas.create(1, { title: 'Вторая' });

      const lists = await requestList(test);

      const link = '<tg-button type="callback_data" style="link"';
      assert.deepEqual(lists, [
        `<p>Ваши идеи (2)</p><p>1. 🆕 ${link} data="open:${second.id}">Вторая</tg-button>` +
          `<br>2. 🆕 ${link} data="open:${first.id}">Первая</tg-button></p>`,
      ]);
      const payload = test.api.lastCall('sendRichMessage')?.payload;
      assert.equal(payload?.reply_markup, undefined);
      assert.equal((payload?.rich_message as { skip_entity_detection?: boolean }).skip_entity_detection, true);
    }));

  it('Пустой список', () =>
    withBot(async (test) => {
      const lists = await requestList(test);

      assert.deepEqual(lists, []);
      assert.equal(lastSentText(test.api), EMPTY_LIST_TEXT);
    }));

  it('Открытие карточки из списка', () =>
    withBot(async (test) => {
      const idea = test.ideas.create(1, { title: 'Первая' });
      test.ideas.create(1, { title: 'Вторая' });
      const [html] = await requestList(test);

      await clickButton(test.bot, 1, listItems(html)[1].data);

      assert.equal(lastEditedText(test.api), formatCard(idea));
    }));

  it('Больше двадцати идей', () =>
    withBot(async (test) => {
      for (let index = 1; index <= 25; index += 1) test.ideas.create(1, { title: `Идея ${index}` });

      const [html] = await requestList(test);

      assert.deepEqual(
        listItems(html).map((item) => item.title),
        Array.from({ length: 25 }, (_, index) => `Идея ${25 - index}`),
      );
    }));

  it('Длинное название', () =>
    withBot(async (test) => {
      const title = 'о'.repeat(200);
      test.ideas.create(1, { title });

      const [html] = await requestList(test);

      assert.equal(listItems(html)[0].title, title);
    }));

  it('Название из нескольких строк', () =>
    withBot(async (test) => {
      test.ideas.create(1, { title: 'Раз\nдва\r\n\r\nтри' });

      const [html] = await requestList(test);

      assert.equal(listItems(html)[0].title, 'Раз два три');
    }));

  it('Особые символы в названии', () =>
    withBot(async (test) => {
      test.ideas.create(1, { title: '<b>a & "b"</b> https://example.com' });

      const [html] = await requestList(test);

      assert.equal(listItems(html)[0].title, '&lt;b&gt;a &amp; &quot;b&quot;&lt;/b&gt; https://example.com');
    }));

  it('Длинный список делится на сообщения', () =>
    withBot(async (test) => {
      // Кириллица по 200 символов упирается в размер разметки, короткая латиница — тоже.
      for (let index = 1; index <= 400; index += 1) test.ideas.create(1, { title: 'о'.repeat(200) });
      for (let index = 1; index <= 400; index += 1) test.ideas.create(1, { title: 'a' });

      const lists = await requestList(test);

      assert.ok(lists.length > 1);
      assert.ok(lists[0].startsWith('<p>Ваши идеи (800)</p>'));
      assert.ok(lists.slice(1).every((html) => !html.includes('Ваши идеи')));
      for (const html of lists) {
        assert.ok(Buffer.byteLength(html) <= LIST_MAX_HTML_BYTES);
        assert.ok(html.replace(/<br>/g, '\n').replace(/<[^>]+>/g, '').length <= LIST_MAX_TEXT_LENGTH);
      }
      const data = lists.flatMap((html) => listItems(html).map((item) => item.data));
      assert.equal(new Set(data).size, 800);
      assert.equal(data.length, 800);
      const numbers = lists.flatMap((html) => [...html.matchAll(/(\d+)\. 🆕/g)].map((match) => Number(match[1])));
      assert.deepEqual(numbers, Array.from({ length: 800 }, (_, index) => index + 1));
    }));
});
