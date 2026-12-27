import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  STATUS_CODES,
  STATUS_LIST,
  STATUSES,
  getStatus,
  isStatusCode,
  statusLabel,
} from '../src/domain/status.ts';

describe('статусы идей', () => {
  it('содержит все пять статусов с ожидаемыми подписями', () => {
    assert.deepEqual(
      STATUS_CODES.map((code) => STATUSES[code].label),
      ['Новая', 'В работе', 'Реализована', 'Отложена', 'Заброшена'],
    );
  });

  it('у каждого статуса есть эмодзи и непустая подпись', () => {
    for (const meta of STATUS_LIST) {
      assert.ok(meta.emoji.length > 0, `эмодзи для ${meta.code}`);
      assert.ok(meta.label.length > 0, `подпись для ${meta.code}`);
    }
  });

  it('isStatusCode принимает только известные коды', () => {
    for (const code of STATUS_CODES) {
      assert.equal(isStatusCode(code), true);
    }
    for (const invalid of ['', 'NEW', 'unknown', 'in-progress', 'new ']) {
      assert.equal(isStatusCode(invalid), false, invalid);
    }
  });

  it('statusLabel объединяет эмодзи и подпись', () => {
    assert.equal(statusLabel('new'), '🆕 Новая');
    assert.equal(statusLabel('in_progress'), '🔨 В работе');
    assert.equal(statusLabel('done'), '✅ Реализована');
    assert.equal(statusLabel('deferred'), '⏸ Отложена');
    assert.equal(statusLabel('dropped'), '🗑 Заброшена');
  });

  it('getStatus возвращает метаданные статуса', () => {
    assert.deepEqual(getStatus('done'), { code: 'done', label: 'Реализована', emoji: '✅' });
  });
});
