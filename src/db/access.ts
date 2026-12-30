import type { DatabaseSync } from 'node:sqlite';

/**
 * Хранит пользователей бота. Один из них может быть отмечен главным администратором.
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
   * Прежний главный остаётся пользователем.
   */
  setMainAdmin(telegramId: number): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE allowed_users SET is_main_admin = 0 WHERE is_main_admin = 1').run();
      this.addUser(telegramId);
      this.db
        .prepare('UPDATE allowed_users SET is_main_admin = 1 WHERE telegram_id = ?')
        .run(telegramId);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
