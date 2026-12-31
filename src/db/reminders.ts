import type { DatabaseSync } from 'node:sqlite';

import type { StatusCode } from '../domain/status.ts';
import type { Idea } from './ideas.ts';

export interface Reminder {
  id: number;
  ideaId: number;
  ownerId: number;
  remindAt: string;
  createdAt: string;
}

export interface DueReminder {
  reminder: Reminder;
  idea: Idea;
}

interface ReminderRow {
  id: number;
  idea_id: number;
  owner_id: number;
  remind_at: string;
  created_at: string;
}

interface DueRow extends ReminderRow {
  i_id: number;
  i_owner_id: number;
  i_title: string;
  i_description: string;
  i_status: string;
  i_created_at: string;
  i_updated_at: string;
}

const REMINDER_COLUMNS = 'id, idea_id, owner_id, remind_at, created_at';

function mapReminder(row: ReminderRow): Reminder {
  return {
    id: Number(row.id),
    ideaId: Number(row.idea_id),
    ownerId: Number(row.owner_id),
    remindAt: row.remind_at,
    createdAt: row.created_at,
  };
}

export class ReminderRepository {
  private readonly db: DatabaseSync;
  private readonly now: () => Date;

  constructor(db: DatabaseSync, now: () => Date = () => new Date()) {
    this.db = db;
    this.now = now;
  }

  /**
   * Устанавливает или переназначает напоминание идеи.
   * У идеи всегда не более одной строки в reminders: повторный вызов обновляет срок.
   */
  setForIdea(ideaId: number, ownerId: number, remindAt: string): Reminder {
    const timestamp = this.now().toISOString();
    this.db
      .prepare(
        `INSERT INTO reminders (idea_id, owner_id, remind_at, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(idea_id) DO UPDATE SET
           owner_id = excluded.owner_id,
           remind_at = excluded.remind_at,
           created_at = excluded.created_at`,
      )
      .run(ideaId, ownerId, remindAt, timestamp);

    const reminder = this.getForIdea(ideaId, ownerId);
    if (reminder === null) {
      throw new Error('Не удалось прочитать только что сохранённое напоминание');
    }
    return reminder;
  }

  getForIdea(ideaId: number, ownerId: number): Reminder | null {
    const row = this.db
      .prepare(`SELECT ${REMINDER_COLUMNS} FROM reminders WHERE idea_id = ? AND owner_id = ?`)
      .get(ideaId, ownerId) as unknown as ReminderRow | undefined;
    return row === undefined ? null : mapReminder(row);
  }

  /**
   * Возвращает напоминания пользователей со сроком не позже nowIso вместе с их идеями.
   * Напоминания тех, у кого нет полного доступа, не выбираются и остаются в базе.
   * Сравнение строк корректно, потому что remind_at хранится в UTC ISO-формате.
   */
  listDue(nowIso: string): DueReminder[] {
    const rows = this.db
      .prepare(
        `SELECT r.id, r.idea_id, r.owner_id, r.remind_at, r.created_at,
                i.id AS i_id,
                i.owner_id AS i_owner_id,
                i.title AS i_title,
                i.description AS i_description,
                i.status AS i_status,
                i.created_at AS i_created_at,
                i.updated_at AS i_updated_at
         FROM reminders r
         JOIN ideas i ON i.id = r.idea_id
         JOIN allowed_users u ON u.telegram_id = r.owner_id AND u.access = 'full'
         WHERE r.remind_at <= ?
         ORDER BY r.remind_at ASC, r.id ASC`,
      )
      .all(nowIso) as unknown as DueRow[];

    return rows.map((row) => ({
      reminder: mapReminder(row),
      idea: {
        id: Number(row.i_id),
        ownerId: Number(row.i_owner_id),
        title: row.i_title,
        description: row.i_description,
        status: row.i_status as StatusCode,
        createdAt: row.i_created_at,
        updatedAt: row.i_updated_at,
      },
    }));
  }

  /**
   * Удаляет напоминание, только если его срок не изменился с момента чтения.
   * Защищает от удаления нового напоминания, переназначенного во время отправки.
   */
  deleteIfUnchanged(reminder: Pick<Reminder, 'id' | 'remindAt'>): boolean {
    const result = this.db
      .prepare('DELETE FROM reminders WHERE id = ? AND remind_at = ?')
      .run(reminder.id, reminder.remindAt);
    return Number(result.changes) > 0;
  }
}
