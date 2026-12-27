import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { AccessRepository } from '../src/db/access.ts';
import { openDatabase } from '../src/db/connection.ts';
import { AccessService } from '../src/services/access.ts';

describe('AccessRepository', () => {
  it('возвращает null, пока владелец не назначен', () => {
    const db = openDatabase(':memory:');
    try {
      assert.equal(new AccessRepository(db).getOwner(), null);
    } finally {
      db.close();
    }
  });

  it('назначает владельца один раз и не перезаписывает первого', () => {
    const db = openDatabase(':memory:');
    try {
      const repo = new AccessRepository(db);

      assert.equal(repo.setOwner(100), true);
      assert.equal(repo.getOwner(), 100);

      assert.equal(repo.setOwner(200), false);
      assert.equal(repo.getOwner(), 100);
    } finally {
      db.close();
    }
  });

  it('сохраняет владельца в файле БД между перезапусками', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idea-bot-access-'));
    const dbPath = join(dir, 'ideas.db');
    try {
      const first = openDatabase(dbPath);
      new AccessRepository(first).setOwner(555);
      first.close();

      const second = openDatabase(dbPath);
      try {
        assert.equal(new AccessRepository(second).getOwner(), 555);
      } finally {
        second.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('AccessService', () => {
  it('при заданном allowlist допускает только пользователей из списка', () => {
    const db = openDatabase(':memory:');
    try {
      const repo = new AccessRepository(db);
      const access = new AccessService([1, 2], repo);

      assert.equal(access.isAllowlistConfigured(), true);
      assert.equal(access.isAllowed(1), true);
      assert.equal(access.isAllowed(2), true);
      assert.equal(access.isAllowed(3), false);
      assert.equal(access.claimOwnershipIfUnconfigured(3), false);
      assert.equal(repo.getOwner(), null);
    } finally {
      db.close();
    }
  });

  it('allowlist имеет приоритет над владельцем из БД', () => {
    const db = openDatabase(':memory:');
    try {
      const repo = new AccessRepository(db);
      repo.setOwner(42);

      const access = new AccessService([1], repo);
      assert.equal(access.isAllowed(42), false);
      assert.equal(access.isAllowed(1), true);
    } finally {
      db.close();
    }
  });

  it('при пустом allowlist допускает только назначенного владельца', () => {
    const db = openDatabase(':memory:');
    try {
      const repo = new AccessRepository(db);
      const access = new AccessService([], repo);

      assert.equal(access.isAllowlistConfigured(), false);
      assert.equal(access.isAllowed(100), false);

      assert.equal(access.claimOwnershipIfUnconfigured(100), true);
      assert.equal(access.isAllowed(100), true);

      assert.equal(access.claimOwnershipIfUnconfigured(200), false);
      assert.equal(access.isAllowed(200), false);
      assert.equal(access.isAllowed(100), true);
    } finally {
      db.close();
    }
  });
});
