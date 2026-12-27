import type { DatabaseSync } from 'node:sqlite';

/**
 * Хранит владельца бота, назначенного при первом /start, когда allowlist не задан.
 */
export class AccessRepository {
  private readonly db: DatabaseSync;
  private readonly now: () => Date;

  constructor(db: DatabaseSync, now: () => Date = () => new Date()) {
    this.db = db;
    this.now = now;
  }

  getOwner(): number | null {
    const row = this.db
      .prepare('SELECT telegram_id FROM allowed_users ORDER BY added_at ASC, telegram_id ASC LIMIT 1')
      .get() as { telegram_id: number } | undefined;
    return row === undefined ? null : Number(row.telegram_id);
  }

  /**
   * Назначает владельца, только если его ещё нет.
   * Возвращает true, если владелец назначен этим вызовом.
   */
  setOwner(telegramId: number): boolean {
    if (this.getOwner() !== null) return false;

    const result = this.db
      .prepare('INSERT OR IGNORE INTO allowed_users (telegram_id, added_at) VALUES (?, ?)')
      .run(telegramId, this.now().toISOString());
    return Number(result.changes) > 0;
  }
}
