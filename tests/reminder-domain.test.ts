import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  MAX_REMINDER_DAYS,
  MAX_REMINDER_MINUTES,
  MIN_REMINDER_MINUTES,
  parseReminderDelay,
} from '../src/domain/reminder.ts';

describe('parseReminderDelay', () => {
  it('разбирает русские единицы: минуты, часы, дни, недели', () => {
    assert.equal(parseReminderDelay('30м'), 30);
    assert.equal(parseReminderDelay('2ч'), 120);
    assert.equal(parseReminderDelay('3д'), 3 * 24 * 60);
    assert.equal(parseReminderDelay('1н'), 7 * 24 * 60);
  });

  it('принимает латинские единицы m/h/d/w', () => {
    assert.equal(parseReminderDelay('45m'), 45);
    assert.equal(parseReminderDelay('2h'), 120);
    assert.equal(parseReminderDelay('3d'), 3 * 24 * 60);
    assert.equal(parseReminderDelay('2w'), 2 * 7 * 24 * 60);
  });

  it('не зависит от регистра, пробелов по краям и пробела перед единицей', () => {
    assert.equal(parseReminderDelay(' 30 м '), 30);
    assert.equal(parseReminderDelay('2Ч'), 120);
    assert.equal(parseReminderDelay('3Д'), 3 * 24 * 60);
    assert.equal(parseReminderDelay('1Н'), 7 * 24 * 60);
    assert.equal(parseReminderDelay('2H'), 120);
    assert.equal(parseReminderDelay('10M'), 10);
    assert.equal(parseReminderDelay('030м'), 30);
  });

  it('принимает граничные сроки: 1 минута и 365 дней', () => {
    assert.equal(MIN_REMINDER_MINUTES, 1);
    assert.equal(MAX_REMINDER_DAYS, 365);
    assert.equal(MAX_REMINDER_MINUTES, 365 * 24 * 60);
    assert.equal(parseReminderDelay('1м'), 1);
    assert.equal(parseReminderDelay('365д'), MAX_REMINDER_MINUTES);
    assert.equal(parseReminderDelay('52н'), 52 * 7 * 24 * 60);
  });

  it('отклоняет сроки вне диапазона', () => {
    assert.equal(parseReminderDelay('0м'), null);
    assert.equal(parseReminderDelay('366д'), null);
    assert.equal(parseReminderDelay('53н'), null);
    assert.equal(parseReminderDelay('525601м'), null);
    assert.equal(parseReminderDelay('999999999999999999999999999999м'), null);
  });

  it('отклоняет пустой и непонятный ввод', () => {
    for (const input of ['', '   ', 'завтра', '30', 'м', '1 месяц', 'скоро', '1e3м']) {
      assert.equal(parseReminderDelay(input), null, JSON.stringify(input));
    }
  });

  it('отклоняет дробные, отрицательные, нулевые и составные сроки', () => {
    for (const input of [
      '1.5ч',
      '0.5ч',
      '-5м',
      '+5м',
      '0ч',
      '1ч30м',
      '2 дня',
      '30с',
      '30мин',
      '2hours',
    ]) {
      assert.equal(parseReminderDelay(input), null, JSON.stringify(input));
    }
  });
});
