import type { IdeaTextField } from '../db/ideas.ts';

/**
 * Пометка правки: кнопка ✏️ вставляет её в поле ввода вместе со старым текстом,
 * и по ней бот понимает, что именно меняется. Строится и разбирается только здесь.
 */
const FIELD_NAMES: Readonly<Record<IdeaTextField, string>> = {
  title: 'заголовок',
  description: 'описание',
};

export type EditMessage =
  | { kind: 'edit'; ideaId: number; field: IdeaTextField; value: string }
  /** Сообщение из вставки ✏️, в котором пометку стёрли или испортили. */
  | { kind: 'no-marker' };

export function editQuery(ideaId: number, field: IdeaTextField, current: string): string {
  return `#${ideaId} ${FIELD_NAMES[field]}: ${current}`;
}

/**
 * Разбирает сообщение пользователя. Telegram ставит перед вставленным текстом имя бота,
 * но пометка понимается и без него. Возвращает null, если это не правка.
 */
export function parseEditMessage(text: string, botUsername: string): EditMessage | null {
  const mention = `@${botUsername}`.toLowerCase();
  const rest = text.slice(mention.length);
  const mentioned = text.toLowerCase().startsWith(mention) && /^(\s|$)/.test(rest);
  const body = (mentioned ? rest : text).trimStart();

  const match = /^#(\d+)\s+(заголовок|описание):([\s\S]*)$/i.exec(body);
  if (match === null) return mentioned ? { kind: 'no-marker' } : null;

  const [, id, name, value] = match;
  return {
    kind: 'edit',
    ideaId: Number(id),
    field: name.toLowerCase() === FIELD_NAMES.title ? 'title' : 'description',
    value: value.trim(),
  };
}
