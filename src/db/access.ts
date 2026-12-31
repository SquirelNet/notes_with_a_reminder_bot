import type { DatabaseSync } from 'node:sqlite';

/** Человек в Telegram: номер аккаунта и имя, под которым его видит администратор. */
export interface Profile {
  telegramId: number;
  name: string;
  username: string | null;
}

export type RequestStatus = 'pending' | 'approved' | 'rejected';

export interface AccessRequest extends Profile {
  id: number;
  status: RequestStatus;
  createdAt: string;
}

interface AccessRequestRow {
  id: number;
  telegram_id: number;
  name: string;
  username: string | null;
  status: string;
  created_at: string;
}

const REQUEST_COLUMNS = 'id, telegram_id, name, username, status, created_at';

function mapRequest(row: AccessRequestRow): AccessRequest {
  return {
    id: Number(row.id),
    telegramId: Number(row.telegram_id),
    name: row.name,
    username: row.username,
    status: row.status as RequestStatus,
    createdAt: row.created_at,
  };
}

/**
 * Хранит пользователей бота и запросы доступа. Один из пользователей может быть
 * отмечен главным администратором.
 */
export class AccessRepository {
  private readonly db: DatabaseSync;
  private readonly now: () => Date;

  constructor(db: DatabaseSync, now: () => Date = () => new Date()) {
    this.db = db;
    this.now = now;
  }

  isUser(telegramId: number): boolean {
    return (
      this.db.prepare('SELECT 1 FROM allowed_users WHERE telegram_id = ?').get(telegramId) !==
      undefined
    );
  }

  addUser(telegramId: number): void {
    this.db
      .prepare('INSERT OR IGNORE INTO allowed_users (telegram_id, added_at) VALUES (?, ?)')
      .run(telegramId, this.now().toISOString());
  }

  getMainAdmin(): number | null {
    const row = this.db
      .prepare('SELECT telegram_id FROM allowed_users WHERE is_main_admin = 1')
      .get() as { telegram_id: number } | undefined;
    return row === undefined ? null : Number(row.telegram_id);
  }

  /**
   * Делает пользователя главным администратором, добавляя его при необходимости.
   * Прежний главный остаётся пользователем. Ожидающий запрос нового главного закрывается.
   */
  setMainAdmin(telegramId: number): void {
    this.transaction(() => {
      this.db.prepare('UPDATE allowed_users SET is_main_admin = 0 WHERE is_main_admin = 1').run();
      this.addUser(telegramId);
      this.db
        .prepare('UPDATE allowed_users SET is_main_admin = 1 WHERE telegram_id = ?')
        .run(telegramId);
      this.closePendingRequest(telegramId, telegramId);
    });
  }

  /** Все, кто решает по запросам доступа. */
  listAdminIds(): number[] {
    const mainAdmin = this.getMainAdmin();
    return mainAdmin === null ? [] : [mainAdmin];
  }

  createRequest(profile: Profile): AccessRequest {
    const result = this.db
      .prepare(
        `INSERT INTO access_requests (telegram_id, name, username, status, created_at)
         VALUES (?, ?, ?, 'pending', ?)`,
      )
      .run(profile.telegramId, profile.name, profile.username, this.now().toISOString());
    const created = this.getRequest(Number(result.lastInsertRowid));
    if (created === null) throw new Error('Не удалось прочитать только что созданный запрос');
    return created;
  }

  getRequest(id: number): AccessRequest | null {
    const row = this.db
      .prepare(`SELECT ${REQUEST_COLUMNS} FROM access_requests WHERE id = ?`)
      .get(id) as unknown as AccessRequestRow | undefined;
    return row === undefined ? null : mapRequest(row);
  }

  hasPendingRequest(telegramId: number): boolean {
    return (
      this.db
        .prepare(`SELECT 1 FROM access_requests WHERE telegram_id = ? AND status = 'pending'`)
        .get(telegramId) !== undefined
    );
  }

  /** Запросы без решения, от старых к новым. */
  listPendingRequests(): AccessRequest[] {
    const rows = this.db
      .prepare(
        `SELECT ${REQUEST_COLUMNS} FROM access_requests
         WHERE status = 'pending' ORDER BY id ASC`,
      )
      .all() as unknown as AccessRequestRow[];
    return rows.map(mapRequest);
  }

  /** Момент последнего отказа человеку или null, если отказов не было. */
  lastRejectedAt(telegramId: number): string | null {
    const row = this.db
      .prepare(
        `SELECT MAX(decided_at) AS at FROM access_requests
         WHERE telegram_id = ? AND status = 'rejected'`,
      )
      .get(telegramId) as { at: string | null } | undefined;
    return row?.at ?? null;
  }

  /**
   * Решает запрос и при одобрении сразу открывает доступ.
   * Возвращает решённый запрос или null, если его нет либо он уже решён.
   */
  decideRequest(
    id: number,
    decision: Exclude<RequestStatus, 'pending'>,
    adminId: number,
  ): AccessRequest | null {
    return this.transaction(() => {
      const result = this.db
        .prepare(
          `UPDATE access_requests SET status = ?, decided_at = ?, decided_by = ?
           WHERE id = ? AND status = 'pending'`,
        )
        .run(decision, this.now().toISOString(), adminId, id);
      if (Number(result.changes) === 0) return null;

      const request = this.getRequest(id);
      if (request !== null && decision === 'approved') {
        this.addUser(request.telegramId);
        this.db
          .prepare('UPDATE allowed_users SET name = ?, username = ? WHERE telegram_id = ?')
          .run(request.name, request.username, request.telegramId);
      }
      return request;
    });
  }

  private closePendingRequest(telegramId: number, adminId: number): void {
    this.db
      .prepare(
        `UPDATE access_requests SET status = 'approved', decided_at = ?, decided_by = ?
         WHERE telegram_id = ? AND status = 'pending'`,
      )
      .run(this.now().toISOString(), adminId, telegramId);
  }

  private transaction<T>(run: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
