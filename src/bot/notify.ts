import type { Api } from 'grammy';

import type { InlineKeyboardMarkup } from './views.ts';

/**
 * Пишет человеку по инициативе бота. Недоставка (например, бот заблокирован) не должна
 * прерывать действие, поэтому ошибка уходит в лог, а вызывающий получает false.
 */
export async function notify(
  api: Api,
  telegramId: number,
  text: string,
  keyboard?: InlineKeyboardMarkup,
): Promise<boolean> {
  try {
    await api.sendMessage(
      telegramId,
      text,
      keyboard === undefined ? undefined : { reply_markup: keyboard },
    );
    return true;
  } catch (error) {
    console.error('Не удалось отправить сообщение о доступе:', error);
    return false;
  }
}
