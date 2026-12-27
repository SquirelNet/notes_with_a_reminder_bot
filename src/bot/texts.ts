export const COMMANDS_HELP =
  'Команды:\n/add — записать идею\n/list — список идей\n/help — справка\n/cancel — отменить ввод';

export const WELCOME_TEXT = `Привет! Я бот для идей, которые не хочется забыть реализовать.\n\n${COMMANDS_HELP}`;

export const HELP_TEXT = `Я помогаю записывать идеи, чтобы не забыть их реализовать.\n\n${COMMANDS_HELP}`;

export const ACCESS_DENIED_TEXT = 'Извините, доступ к боту ограничен.';

export const EMPTY_LIST_TEXT = 'Идей пока нет. Добавьте первую командой /add.';

export const IDEA_NOT_FOUND_TEXT = 'Идея не найдена.';

export const UNKNOWN_INPUT_TEXT =
  'Не понял ввод. Доступные команды: /add, /list, /help, /cancel.';

export const ADD_TITLE_PROMPT =
  'Напишите заголовок идеи. Для отмены отправьте /cancel.';

export const EMPTY_TITLE_PROMPT =
  'Заголовок не может быть пустым. Напишите заголовок идеи или отправьте /cancel.';

export const ADD_CANCELLED_TEXT = 'Добавление идеи отменено. Ничего не сохранено.';

export const NOTHING_TO_CANCEL_TEXT =
  'Сейчас нечего отменять. Доступные команды: /add, /list, /help.';

export const ADD_SKIP_STALE_TEXT =
  'Ввод идеи уже завершён. Начните заново командой /add.';

export const UNKNOWN_ACTION_TEXT = 'Неизвестное действие.';

export const UNKNOWN_STATUS_TEXT = 'Неизвестный статус.';

export function addDescriptionPrompt(title: string): string {
  return `Заголовок: «${title}».\n\nТеперь напишите описание идеи или нажмите «Пропустить». Для отмены отправьте /cancel.`;
}

export function statusChangedText(label: string): string {
  return `Статус: ${label}`;
}

export const REMIND_DELAY_PROMPT =
  'Через сколько напомнить? Напишите число и единицу: 30м, 2ч, 3д, 1н. Для отмены отправьте /cancel.';

export const REMIND_DELAY_INVALID =
  'Не понял срок. Напишите число и единицу: 30м, 2ч, 3д, 1н. Для отмены отправьте /cancel.';

export const REMIND_CANCELLED_TEXT = 'Установка напоминания отменена.';

export function reminderSetText(dateText: string): string {
  return `✅ Напоминание установлено на ${dateText}.`;
}
