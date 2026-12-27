# Design

## Context

См. `proposal.md` — Why. Текущее состояние: бот на grammY с long polling, SQLite через `node:sqlite` (`openDatabase` создаёт схему `IF NOT EXISTS` при каждом открытии), репозитории `IdeaRepository` и `AccessRepository`, обработчики в `src/bot/handlers.ts`, представления в `src/bot/views.ts`, тексты в `src/bot/texts.ts`, пошаговый ввод `/add` в `src/bot/add-flow.ts` (состояние в памяти процесса). Тесты используют `node:test`, заглушку Telegram API `installApiStub` и внедряемые `now`. Реальная БД пользователя (`data/ideas.db`) уже создана и не должна терять данные.

## Goals / Non-Goals

**Goals:**
- Хранить одно активное напоминание на идею в SQLite и переживать перезапуск.
- Установка срока с карточки, валидация и отмена ввода в едином потоке с `/add`.
- Надёжная доставка: одноразовость, повтор при ошибке, доставка просроченных после простоя.
- Тестируемость без сети и без реальных таймеров (внедряемые `now`, ручной вызов доставки).

**Non-Goals:**
- Повторяющиеся напоминания, несколько напоминаний на идею, отмена без переназначения.
- Напоминания на абсолютную дату/время, выбор часового пояса, учёт «сон»-режима Telegram.
- Отдельный планировщик/воркер/очередь вне процесса бота.

## Decisions

### Хранение: таблица `reminders` с `idea_id UNIQUE`
```sql
CREATE TABLE IF NOT EXISTS reminders (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  idea_id    INTEGER NOT NULL UNIQUE REFERENCES ideas(id) ON DELETE CASCADE,
  owner_id   INTEGER NOT NULL,
  remind_at  TEXT    NOT NULL,
  created_at TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reminders_remind_at ON reminders(remind_at);
```
- `idea_id UNIQUE` в БД гарантирует «одно активное напоминание на идею»; переназначение — `INSERT ... ON CONFLICT(idea_id) DO UPDATE SET owner_id=excluded.owner_id, remind_at=excluded.remind_at, created_at=excluded.created_at` (id строки сохраняется).
- `remind_at` — UTC ISO-строка (`toISOString()`), лексикографическое сравнение `remind_at <= ?` корректно для фиксированного формата.
- `owner_id` денормализован, чтобы выборка должников и проверка владельца не требовали лишних join'ов; при выборке срока JOIN с `ideas` даёт актуальную карточку.
- Альтернатива «добавить `remind_at` в `ideas`» отклонена: размывает домен идеи, не позволяет хранить историю/метаданные напоминания и сложнее расширяется.
- Схема добавляется в общий `SCHEMA` в `connection.ts` через `CREATE TABLE IF NOT EXISTS`, поэтому существующая БД обновляется при следующем открытии без миграционного инструмента.

### Репозиторий `src/db/reminders.ts`
- Тип `Reminder { id, ideaId, ownerId, remindAt, createdAt }`.
- `setForIdea(ideaId, ownerId, remindAtIso): Reminder` — upsert и чтение строки.
- `getForIdea(ideaId, ownerId): Reminder | null` — для карточки (проверка владельца в запросе).
- `listDue(nowIso): DueReminder[]` — `{ reminder, idea }` через JOIN с `ideas`, `WHERE remind_at <= ? ORDER BY remind_at ASC, id ASC`.
- `deleteIfUnchanged(reminder): boolean` — `DELETE FROM reminders WHERE id = ? AND remind_at = ?`. Условие по `remind_at` защищает от гонки: если пользователь перенёс срок, пока шла отправка, новое напоминание не будет удалено.
- Время берётся из `now: () => Date` (как в существующих репозиториях).

### Разбор срока `src/domain/reminder.ts`
- `parseReminderDelay(input: string): number | null` — возвращает число минут или `null`.
- Формат: целое положительное число + единица (без пробела или с пробелом, регистр не важен): `м`/`m` — минуты, `ч`/`h` — часы, `д`/`d` — дни, `н`/`w` — недели. Дробные, отрицательные, нулевые и прочий текст отклоняются.
- Границы: `MIN_REMINDER_MINUTES = 1`, `MAX_REMINDER_MINUTES = 365 * 24 * 60` (365 дней).
- Альтернатива «свободный парсинг дат» отклонена: для альфы достаточно относительного срока, а явные единицы дают однозначные подсказки и простые тесты.

### Ввод срока: отдельный `ReminderFlow` и приоритет над `/add`
- `src/bot/reminder-flow.ts` — `ReminderFlow` (`Map<userId, { ideaId }>`), по аналогии с `AddFlow`, состояние в памяти процесса.
- Взаимное исключение: запуск `/add` очищает `ReminderFlow`, запуск ввода срока (callback `remind:<id>`) очищает `AddFlow`. `/start`, `/help`, `/list` и неизвестная команда очищают оба; `/cancel` очищает оба и отвечает по тому, что было активно (`ADD_CANCELLED_TEXT` → `REMIND_CANCELLED_TEXT` → `NOTHING_TO_CANCEL_TEXT`).
- В `message:text`: после проверки на команду сначала проверяется `ReminderFlow`, затем `AddFlow`, иначе `UNKNOWN_INPUT_TEXT`. Невалидный срок оставляет `ReminderFlow` активным.
- Callback `remind:<id>`: проверка владельца через `ideas.getByIdForOwner` (как у `open:`), для чужой/несуществующей/битого id — `answerCallbackQuery({ text: 'Идея не найдена.', show_alert: true })`; для своей — `answerCallbackQuery()`, запуск `ReminderFlow`, отправка `REMIND_DELAY_PROMPT` новым сообщением (карточка остаётся на месте).

### Представления и тексты
- `remindIdeaCallback(id) => 'remind:<id>'`; длина с id до 10 цифр — 18 байт, в лимит 64 байта укладывается.
- `cardKeyboard(idea, reminder?)`: прежние ряды статусов (по два) + последний ряд из одной кнопки: `⏰ Изменить напоминание` при активном напоминании, иначе `⏰ Напомнить`.
- `formatCard(idea, reminder?)`: к прежним строкам добавляется пустая строка и `⏰ Напоминание: <ДД.ММ.ГГГГ, ЧЧ:ММ>` при наличии напоминания. Дата форматируется в локальном времени сервера вручную (`formatReminderTime`), без ICU-зависимостей — тесты детерминированы на одном хосте.
- `showCard(ctx, idea)` сам читает активное напоминание (`reminders.getForIdea`), поэтому открытие карточки и смена статуса автоматически сохраняют строку напоминания и подпись кнопки.
- После установки срока бот отправляет подтверждение `✅ Напоминание установлено на <ДД.ММ.ГГГГ, ЧЧ:ММ>.` и затем новую карточку с активным напоминанием.
- Тексты: `REMIND_DELAY_PROMPT`, `REMIND_DELAY_INVALID`, `REMIND_CANCELLED_TEXT`, `reminderSetText(dateText)`; уведомление о срабатывании формирует `formatReminderNotification(idea)` = `⏰ Напоминание!\n\n` + `formatCard(idea)` (без строки напоминания, так как оно уже сработало и удаляется).
- При срабатывании используется `cardKeyboard(idea)` без напоминания → кнопка снова «⏰ Напомнить», можно поставить заново.

### Доставка и планировщик `src/services/reminders.ts`
- `sendDueReminders(bot, reminders, now): Promise<{ sent; failed }>` — берёт `reminders.listDue(now.toISOString())`, для каждого шлёт `bot.api.sendMessage(ownerId, formatReminderNotification(idea), { reply_markup: cardKeyboard(idea) })`; при успехе `deleteIfUnchanged(reminder)` и `sent++`; при ошибке логирует, сохраняет напоминание и `failed++` (продолжает остальные).
- `startReminderScheduler(bot, reminders, { intervalMs = 15_000, now, onError }): { stop() }` — запускает проверку сразу (доставка просроченных при старте), затем `setInterval`; флаг `running` не даёт параллельным тикам обработать одно напоминание дважды; `timer.unref()` и `clearInterval` в `stop()`.
- Планировщик запускается в `src/index.ts` перед `bot.start(...)`, останавливается в `finally` перед `db.close()`. В тестах таймеры не нужны: доставка проверяется прямым вызовом `sendDueReminders` с внедряемым `now`, а обвязка планировщика — коротким интервалом.
- Альтернатива «отдельный процесс/cron» отклонена для альфы: усложняет запуск и доступ к тому же SQLite; долгоживущий процесс бота уже есть.

### Внедрение зависимостей
- `BotDependencies` получает `reminders: ReminderRepository` и опциональный `now?: () => Date` (по умолчанию `() => new Date()`); `createBot` создаёт `ReminderFlow` и передаёт всё в `registerHandlers`.
- `createTestBot` в `tests/helpers.ts` создаёт `ReminderRepository` на той же БД, прокидывает `now` в репозитории и бота, отдаёт `reminders` наружу. Заглушка API получает режим отказа `sendMessage` для проверки повтора.

## Risks / Trade-offs

- [Тик раз в 15 секунд — напоминание может опоздать до ~15 с] → приемлемо для альфы; интервал задаётся параметром `intervalMs`, при необходимости уменьшается.
- [После перезапуска напоминание может прийти позже срока, если бот был выключен] → просроченные доставляются сразу при старте; это зафиксировано в спецификации.
- [Несколько экземпляров бота на одной БД могут продублировать отправку] → на один токен и так допускается один экземпляр (long polling даёт 409 при втором); условие `deleteIfUnchanged` снижает риск в рамках одного процесса с асинхронной отправкой.
- [Отправка удалась, а удаление строки — нет] → при следующем тике возможно повторное напоминание; операция удаления локальная и простая, риск минимален.
- [Пользователь заблокировал бота: ошибка отправки повторяется каждый тик] → лог раз в тик; в альфе допустимо, повтор следует из требования не терять напоминание. Позже можно добавить лимит попыток.
- [Незавершённый ввод срока теряется при перезапуске] → пользователь снова нажимает кнопку на карточке; сохранённые напоминания не страдают.
- [Время показывается в локальном времени сервера, часовой пояс не настраивается] → для личного бота на одном хосте этого достаточно; при переносе на сервер в другом поясе нужно будет добавить настройку.

## Migration Plan

- Данные не мигрируются: `CREATE TABLE IF NOT EXISTS reminders` и индекс добавляются в `openDatabase` и создаются при следующем запуске на существующем `data/ideas.db`; таблицы `ideas` и `allowed_users` не меняются.
- Развёртывание: перезапустить бота (`npm start`); старые идеи и владелец сохраняются, напоминания начинают работать сразу.
- Откат: вернуть предыдущую версию кода; таблица `reminders` останется неиспользуемой и не мешает (при желании удаляется `DROP TABLE reminders`). Внешних зависимостей и переменных окружения нет.
