import type { DatabaseSync } from 'node:sqlite';

import type { StatusCode } from '../domain/status.ts';

export interface Idea {
  id: number;
  ownerId: number;
  title: string;
  description: string;
  status: StatusCode;
  createdAt: string;
  updatedAt: string;
}

/** Поле идеи, текст которого можно изменить. Совпадает с именем колонки. */
export type IdeaTextField = 'title' | 'description';

export interface NewIdeaInput {
  title: string;
  description?: string;
}

interface IdeaRow {
  id: number;
  owner_id: number;
  title: string;
  description: string;
  status: string;
  created_at: string;
  updated_at: string;
}

function mapRow(row: IdeaRow): Idea {
  return {
    id: Number(row.id),
    ownerId: Number(row.owner_id),
    title: row.title,
    description: row.description,
    status: row.status as StatusCode,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SELECT_COLUMNS = 'id, owner_id, title, description, status, created_at, updated_at';

export class IdeaRepository {
  private readonly db: DatabaseSync;
  private readonly now: () => Date;

  constructor(db: DatabaseSync, now: () => Date = () => new Date()) {
    this.db = db;
    this.now = now;
  }

  create(ownerId: number, input: NewIdeaInput): Idea {
    const timestamp = this.now().toISOString();
    const result = this.db
      .prepare(
        `INSERT INTO ideas (owner_id, title, description, status, created_at, updated_at)
         VALUES (?, ?, ?, 'new', ?, ?)`,
      )
      .run(ownerId, input.title, input.description ?? '', timestamp, timestamp);

    const id = Number(result.lastInsertRowid);
    const created = this.getByIdForOwner(id, ownerId);
    if (created === null) {
      throw new Error('Не удалось прочитать только что созданную идею');
    }
    return created;
  }

  /** Идеи владельца от новых к старым. Без `limit` возвращает все (`LIMIT -1` в SQLite). */
  listByOwner(ownerId: number, limit = -1): Idea[] {
    const rows = this.db
      .prepare(
        `SELECT ${SELECT_COLUMNS} FROM ideas
         WHERE owner_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
      )
      .all(ownerId, limit) as unknown as IdeaRow[];
    return rows.map(mapRow);
  }

  getByIdForOwner(id: number, ownerId: number): Idea | null {
    const row = this.db
      .prepare(`SELECT ${SELECT_COLUMNS} FROM ideas WHERE id = ? AND owner_id = ?`)
      .get(id, ownerId) as unknown as IdeaRow | undefined;
    return row === undefined ? null : mapRow(row);
  }

  /**
   * Меняет статус идеи, только если она принадлежит ownerId.
   * Возвращает обновлённую идею или null, если идея не найдена у этого владельца.
   */
  updateStatus(id: number, ownerId: number, status: StatusCode): Idea | null {
    const timestamp = this.now().toISOString();
    const result = this.db
      .prepare('UPDATE ideas SET status = ?, updated_at = ? WHERE id = ? AND owner_id = ?')
      .run(status, timestamp, id, ownerId);

    if (Number(result.changes) === 0) return null;
    return this.getByIdForOwner(id, ownerId);
  }

  /** Меняет заголовок или описание по тем же правилам, что и `updateStatus`. */
  updateText(id: number, ownerId: number, field: IdeaTextField, value: string): Idea | null {
    const timestamp = this.now().toISOString();
    const result = this.db
      .prepare(`UPDATE ideas SET ${field} = ?, updated_at = ? WHERE id = ? AND owner_id = ?`)
      .run(value, timestamp, id, ownerId);

    if (Number(result.changes) === 0) return null;
    return this.getByIdForOwner(id, ownerId);
  }
}
