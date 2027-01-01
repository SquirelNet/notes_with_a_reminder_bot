import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { editQuery, parseEditMessage } from '../src/bot/edit-message.ts';

const BOT = 'idea_test_bot';

describe('editQuery', () => {
  it('ставит перед текстом номер идеи и поле', () => {
    assert.equal(editQuery(12, 'title', 'Тёмная тема'), '#12 заголовок: Тёмная тема');
    assert.equal(editQuery(12, 'description', ''), '#12 описание: ');
  });
});

describe('parseEditMessage', () => {
  it('читает вставленный текст с именем бота', () => {
    assert.deepEqual(parseEditMessage('@idea_test_bot #12 заголовок: Новое', BOT), {
      kind: 'edit',
      ideaId: 12,
      field: 'title',
      value: 'Новое',
    });
  });

  it('сохраняет переносы строк описания', () => {
    assert.deepEqual(parseEditMessage('@Idea_Test_Bot #3 описание: раз\n\nдва: три', BOT), {
      kind: 'edit',
      ideaId: 3,
      field: 'description',
      value: 'раз\n\nдва: три',
    });
  });

  it('понимает пометку без имени бота и с заглавной буквы', () => {
    assert.deepEqual(parseEditMessage('#1 Заголовок:Новое', BOT), {
      kind: 'edit',
      ideaId: 1,
      field: 'title',
      value: 'Новое',
    });
  });

  it('отдаёт пустое значение, если после пометки ничего нет', () => {
    assert.deepEqual(parseEditMessage('@idea_test_bot #1 описание:   ', BOT), {
      kind: 'edit',
      ideaId: 1,
      field: 'description',
      value: '',
    });
  });

  it('замечает, что при имени бота пометка стёрта или испорчена', () => {
    for (const text of ['@idea_test_bot Новое название', '@idea_test_bot', '@idea_test_bot #1 заголовк: x']) {
      assert.deepEqual(parseEditMessage(text, BOT), { kind: 'no-marker' }, text);
    }
  });

  it('не считает правкой обычный текст и имя другого бота', () => {
    for (const text of ['30м', 'Идея #1 заголовок: x', '@idea_test_bot_2 привет', '@other_bot #1 заголовок: x']) {
      assert.equal(parseEditMessage(text, BOT), null, text);
    }
  });
});
