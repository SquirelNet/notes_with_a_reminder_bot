import type { DatabaseSync } from 'node:sqlite';

/** Человек в Telegram: номер аккаунта и имя, под которым его видит администратор. */
export interface Profile {
  telegramId: number;
  name: string;
  username: string | null;
}

/** Уровень доступа записанного в базу человека. */
export type UserAccess = 'full' | 'restricted' | 'blocked';

export interface BotUser extends Profile {
  access: UserAccess;
  /** Когда уровень доступа меняли последний раз; null, если не меняли. */
  accessChangedAt: string | null;
  isMainAdmin: boolean;
  /** Главный или назначенный администратор. */
  isAdmin: boolean;
}

interface BotUserRow {
  telegram_id: number;
  name: string;
  username: string | null;
  access: string;
  access_changed_at: string | null;
  is_main_admin: number;
  is_admin: number;
}

const USER_COLUMNS =
  'telegram_id, name, username, access, access_changed_at, is_main_admin, is_admin';

function mapUser(row: BotUserRow): BotUser {
  return {
    telegramId: Number(row.telegram_id),
    name: row.name,
    username: row.username,
    access: row.access as UserAccess,
    accessChangedAt: row.access_changed_at,
    isMainAdmin: Number(row.is_main_admin) === 1,
    isAdmin: Number(row.is_main_admin) === 1 || Number(row.is_admin) === 1,
  };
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

  /** Есть ли у человека полный доступ. */
  isUser(telegramId: number): boolean {
    return this.getUser(telegramId)?.access === 'full';
  }

  getUser(telegramId: number): BotUser | null {
    const row = this.db
      .prepare(`SELECT ${USER_COLUMNS} FROM allowed_users WHERE telegram_id = ?`)
      .get(telegramId) as unknown as BotUserRow | undefined;
    return row === undefined ? null : mapUser(row);
  }

  /** Все записанные в базу люди: сначала главный администратор, затем от старых к новым. */
  listUsers(): BotUser[] {
    const rows = this.db
      .prepare(
        `SELECT ${USER_COLUMNS} FROM allowed_users
         ORDER BY is_main_admin DESC, added_at ASC, telegram_id ASC`,
      )
      .all() as unknown as BotUserRow[];
    return rows.map(mapUser);
  }

  /** Запоминает текущее имя уже записанного человека. */
  updateProfile(profile: Profile): void {
    this.db
      .prepare(
        `UPDATE allowed_users SET name = ?, username = ?
         WHERE telegram_id = ? AND (name IS NOT ? OR username IS NOT ?)`,
      )
      .run(profile.name, profile.username, profile.telegramId, profile.name, profile.username);
  }

  /**
   * Меняет уровень доступа записанного человека и закрывает его ожидающий запрос:
   * администратор уже принял решение, и старая кнопка «Одобрить» не должна его отменить.
   * Возвращает false, если менять нечего.
   */
  setAccess(telegramId: number, access: UserAccess, adminId: number): boolean {
    return this.transaction(() => {
      const changed = this.writeAccess(telegramId, access);
      if (changed) {
        this.closePendingRequest(telegramId, access === 'full' ? 'approved' : 'rejected', adminId);
      }
      return changed;
    });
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
   * Прежний главный остаётся пользователем. Новый главный получает полный доступ,
   * его ожидающий запрос закрывается.
   */
  setMainAdmin(telegramId: number): void {
    this.transaction(() => {
      this.db.prepare('UPDATE allowed_users SET is_main_admin = 0 WHERE is_main_admin = 1').run();
      this.addUser(telegramId);
      this.db
        .prepare('UPDATE allowed_users SET is_main_admin = 1, is_admin = 0 WHERE telegram_id = ?')
        .run(telegramId);
      this.writeAccess(telegramId, 'full');
      this.closePendingRequest(telegramId, 'approved', telegramId);
    });
  }

  /** Все, кто решает по запросам доступа. */
  listAdminIds(): number[] {
    return this.listUsers()
      .filter((user) => user.isAdmin)
      .map((user) => user.telegramId);
  }

  /**
   * Назначает или снимает администратора. Условия проверяются здесь же: только человек
   * с полным доступом и не главный. Возвращает false, если менять нечего или нельзя.
   */
  setAdmin(telegramId: number, isAdmin: boolean): boolean {
    const flag = isAdmin ? 1 : 0;
    const result = this.db
      .prepare(
        `UPDATE allowed_users SET is_admin = ?
         WHERE telegram_id = ? AND is_main_admin = 0 AND access = 'full' AND is_admin <> ?`,
      )
      .run(flag, telegramId, flag);
    return Number(result.changes) > 0;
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
        // У записанного раньше человека имя в базе свежее, чем в запросе.
        if (this.getUser(request.telegramId) === null) {
          this.addUser(request.telegramId);
          this.updateProfile(request);
        }
        this.writeAccess(request.telegramId, 'full');
      }
      return request;
    });
  }

  private writeAccess(telegramId: number, access: UserAccess): boolean {
    const result = this.db
      .prepare(
        `UPDATE allowed_users SET access = ?, access_changed_at = ?
         WHERE telegram_id = ? AND access <> ?`,
      )
      .run(access, this.now().toISOString(), telegramId, access);
    return Number(result.changes) > 0;
  }

  private closePendingRequest(
    telegramId: number,
    decision: Exclude<RequestStatus, 'pending'>,
    adminId: number,
  ): void {
    this.db
      .prepare(
        `UPDATE access_requests SET status = ?, decided_at = ?, decided_by = ?
         WHERE telegram_id = ? AND status = 'pending'`,
      )
      .run(decision, this.now().toISOString(), adminId, telegramId);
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
