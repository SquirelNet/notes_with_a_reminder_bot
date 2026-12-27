export const STATUS_CODES = ['new', 'in_progress', 'done', 'deferred', 'dropped'] as const;

export type StatusCode = (typeof STATUS_CODES)[number];

export interface StatusMeta {
  readonly code: StatusCode;
  readonly label: string;
  readonly emoji: string;
}

export const STATUSES: Readonly<Record<StatusCode, StatusMeta>> = {
  new: { code: 'new', label: 'Новая', emoji: '🆕' },
  in_progress: { code: 'in_progress', label: 'В работе', emoji: '🔨' },
  done: { code: 'done', label: 'Реализована', emoji: '✅' },
  deferred: { code: 'deferred', label: 'Отложена', emoji: '⏸' },
  dropped: { code: 'dropped', label: 'Заброшена', emoji: '🗑' },
};

export const STATUS_LIST: readonly StatusMeta[] = STATUS_CODES.map((code) => STATUSES[code]);

export function isStatusCode(value: string): value is StatusCode {
  return (STATUS_CODES as readonly string[]).includes(value);
}

export function getStatus(code: StatusCode): StatusMeta {
  return STATUSES[code];
}

export function statusLabel(code: StatusCode): string {
  const meta = STATUSES[code];
  return `${meta.emoji} ${meta.label}`;
}
