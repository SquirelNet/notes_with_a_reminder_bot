export const COMMANDS_HELP =
  'Команды:\n/add — записать идею\n/list — список идей\n/help — справка\n/cancel — отменить ввод';

export const WELCOME_TEXT = `Привет! Я бот для идей, которые не хочется забыть реализовать.\n\n${COMMANDS_HELP}`;

export const HELP_TEXT = `Я помогаю записывать идеи, чтобы не забыть их реализовать.\n\n${COMMANDS_HELP}`;

/** Строка справки, которую видят только администраторы. */
export const ADMIN_COMMAND_HELP = '/admin — управление доступом';

export const ACCESS_DENIED_TEXT =
  'У вас нет доступа к боту. Чтобы запросить его, отправьте /start.';

/** Приходит при смене статуса и в ответ на запрещённое действие. */
export const ACCESS_RESTRICTED_TEXT =
  'Ваш доступ ограничен: можно только смотреть свои идеи. Запросить полный доступ: /start.';

export const ACCESS_BLOCKED_TEXT = 'Ваш доступ заблокирован. Запросить его снова: /start.';

export const REQUEST_SENT_TEXT = 'Запрос отправлен, дождитесь решения.';

export const REQUEST_PRIVATE_ONLY_TEXT =
  'Запросить доступ можно только в личном чате: откройте чат с ботом и отправьте /start.';

export const REQUEST_PENDING_TEXT = 'Ваш запрос уже на рассмотрении, дождитесь решения.';

export function requestCooldownText(minutesLeft: number): string {
  return `Новый запрос можно отправить через ${minutesLeft} мин. командой /start.`;
}

export const ACCESS_GRANTED_TEXT = `Доступ открыт, можно пользоваться ботом.\n\n${COMMANDS_HELP}`;

export const ACCESS_REJECTED_TEXT = 'Администратор отклонил ваш запрос доступа.';

export const ADMIN_ONLY_TEXT = 'Это доступно только администраторам.';

export const ADMIN_PRIVATE_ONLY_TEXT = 'Откройте /admin в личном чате с ботом.';

export const ADMIN_MENU_TEXT = 'Управление доступом';

export const NO_REQUESTS_TEXT = 'Запросов без решения нет.';

export function requestsTitle(count: number): string {
  return `Запросы без решения (${count})`;
}

export function usersTitle(count: number): string {
  return `Пользователи (${count})\n\n👑 главный администратор, 🛡 администратор, ✅ полный доступ, 👁 только просмотр, ⛔ заблокирован`;
}

export const MAIN_ADMIN_ONLY_TEXT = 'Это доступно только главному администратору.';

export const ADMIN_GRANTED_TEXT =
  'Вас назначили администратором бота. Управление доступом: /admin.';

export const ADMIN_REVOKED_TEXT =
  'Вы больше не администратор. Ботом можно пользоваться как раньше.';

export function adminsTitle(count: number): string {
  return `Администраторы (${count})`;
}

export const CANDIDATES_TITLE = 'Кого назначить администратором?';

export const NO_CANDIDATES_TEXT = 'Назначить некого: нет обычных пользователей с полным доступом.';

export function roleUnchangedText(isAdmin: boolean): string {
  return isAdmin ? 'Этот человек уже администратор.' : 'Этот человек не администратор.';
}

export const CANNOT_CHANGE_ROLE_TEXT = 'Права этого человека изменить нельзя.';

export const USER_NOT_FOUND_TEXT = 'Пользователь не найден.';

export const CANNOT_MODERATE_TEXT = 'Изменить доступ можно только обычному пользователю.';

export const STATUS_UNCHANGED_TEXT = 'Этот статус уже установлен.';

export const REQUEST_ALREADY_DECIDED_TEXT = 'Запрос уже решён';

export function requestOutcome(status: 'pending' | 'approved' | 'rejected'): string {
  if (status === 'approved') return '✅ Одобрен';
  if (status === 'rejected') return '❌ Отклонён';
  return '⏳ Ждёт решения';
}

export const NOT_DELIVERED_TEXT = '⚠️ Сообщение человеку не доставлено.';

export const EMPTY_LIST_TEXT = 'Идей пока нет. Добавьте первую командой /add.';

export const IDEA_NOT_FOUND_TEXT = 'Идея не найдена.';

export const EDIT_NO_MARKER_TEXT =
  'Ничего не изменено: в сообщении нет пометки вроде «#1 заголовок:». Нажмите ✏️ в карточке ещё раз и не стирайте её.';

export const EDIT_EMPTY_TEXT =
  'Ничего не изменено: после пометки нет текста. Нажмите ✏️ в карточке ещё раз.';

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
