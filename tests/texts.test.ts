import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ACCESS_DENIED_TEXT,
  ADD_CANCELLED_TEXT,
  ADD_SKIP_STALE_TEXT,
  ADD_TITLE_PROMPT,
  EMPTY_LIST_TEXT,
  EMPTY_TITLE_PROMPT,
  HELP_TEXT,
  IDEA_NOT_FOUND_TEXT,
  NOTHING_TO_CANCEL_TEXT,
  UNKNOWN_INPUT_TEXT,
  WELCOME_TEXT,
  addDescriptionPrompt,
  statusChangedText,
} from '../src/bot/texts.ts';

function assertContainsCommands(text: string, commands: string[] = ['/add', '/list', '/help']) {
  for (const command of commands) {
    assert.ok(text.includes(command), `текст должен содержать ${command}: ${text}`);
  }
}

describe('тексты бота', () => {
  it('приветствие содержит приветствие и список команд', () => {
    assert.match(WELCOME_TEXT, /Привет/);
    assertContainsCommands(WELCOME_TEXT, ['/add', '/list', '/help', '/cancel']);
  });

  it('справка содержит список команд', () => {
    assertContainsCommands(HELP_TEXT, ['/add', '/list', '/help', '/cancel']);
  });

  it('отказ в доступе вежливо сообщает об ограничении', () => {
    assert.match(ACCESS_DENIED_TEXT, /доступ/i);
    assert.match(ACCESS_DENIED_TEXT, /ограничен/i);
  });

  it('пустой список подсказывает команду /add', () => {
    assert.ok(EMPTY_LIST_TEXT.includes('/add'));
  });

  it('сообщение об отсутствии идеи', () => {
    assert.equal(IDEA_NOT_FOUND_TEXT, 'Идея не найдена.');
  });

  it('подсказка при неизвестном вводе содержит доступные команды', () => {
    assertContainsCommands(UNKNOWN_INPUT_TEXT);
  });

  it('подсказка на шаге заголовка и пустой заголовок упоминают /cancel', () => {
    assert.ok(ADD_TITLE_PROMPT.includes('/cancel'));
    assert.ok(EMPTY_TITLE_PROMPT.includes('/cancel'));
    assert.match(EMPTY_TITLE_PROMPT, /пуст/i);
  });

  it('подсказка на шаге описания содержит заголовок, «Пропустить» и /cancel', () => {
    const text = addDescriptionPrompt('Бот для идей');
    assert.ok(text.includes('Бот для идей'));
    assert.ok(text.includes('Пропустить'));
    assert.ok(text.includes('/cancel'));
  });

  it('отмена и отсутствие активного ввода сообщают о результате', () => {
    assert.match(ADD_CANCELLED_TEXT, /отмен/i);
    assert.ok(NOTHING_TO_CANCEL_TEXT.includes('/add'));
    assert.ok(ADD_SKIP_STALE_TEXT.includes('/add'));
  });

  it('сообщение о смене статуса содержит подпись статуса', () => {
    assert.equal(statusChangedText('🔨 В работе'), 'Статус: 🔨 В работе');
  });
});
