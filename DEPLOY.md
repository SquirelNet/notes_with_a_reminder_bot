# Деплой на VPS (Docker Compose)

Бот работает одним процессом с long polling: домен, HTTPS и открытые порты не нужны. Нужен Linux-сервер с постоянно работающим Docker и постоянным диском.

Как устроено:

| Что | Где на сервере |
|---|---|
| Код (git clone) | `/opt/notes_with_a_reminder_bot` |
| База и бэкапы | `/var/lib/idea-bot/ideas.db`, `/var/lib/idea-bot/backups/` |
| Секреты | `/opt/notes_with_a_reminder_bot/.env` (права `600`, в git не попадает) |
| Контейнер | `notes-with-a-reminder-bot`, `restart: unless-stopped`, логи с ротацией |

Данные лежат вне контейнера и переживают любые пересборки и обновления. Обновление — короткий перезапуск (несколько секунд); схема БД доводится миграциями при старте.

## 1. Подготовка сервера

Нужен VPS с Ubuntu/Debian (достаточно 1 vCPU и 512 МБ–1 ГБ RAM). Установите Git и Docker с плагином Compose:

```bash
sudo apt-get update
sudo apt-get install -y git
curl -fsSL https://get.docker.com | sudo sh
docker compose version
```

Команды ниже рассчитаны на работу через `sudo` (или под `root` — тогда `sudo` можно опустить).

## 2. Доступ к приватному репозиторию

Создайте на сервере отдельный SSH-ключ (deploy key):

```bash
ssh-keygen -t ed25519 -f ~/.ssh/idea_bot_deploy -N "" -C "idea-bot-deploy"
cat ~/.ssh/idea_bot_deploy.pub
```

Добавьте этот публичный ключ в GitHub: репозиторий → **Settings → Deploy keys → Add deploy key**, права read-only достаточно. Затем добавьте алиас в `~/.ssh/config`:

```sshconfig
Host github.com-idea-bot
  HostName github.com
  User git
  IdentityFile ~/.ssh/idea_bot_deploy
  IdentitiesOnly yes
```

Проверка: `ssh -T git@github.com-idea-bot` должен ответить приветствием аккаунта.

## 3. Код и каталог данных

```bash
sudo git clone git@github.com-idea-bot:SquirelNet/notes_with_a_reminder_bot.git /opt/notes_with_a_reminder_bot
sudo install -d -o 1000 -g 1000 -m 750 /var/lib/idea-bot
sudo install -d -m 750 /var/lib/idea-bot/backups
```

`1000` — UID пользователя `node` внутри контейнера; без этого бот не сможет писать в базу.

## 4. Файл `.env`

```bash
cd /opt/notes_with_a_reminder_bot
sudo nano .env
```

Минимальный набор для сервера:

```dotenv
BOT_TOKEN=123456789:AA...ваш_токен
ADMIN_USER_ID=123456789
TZ=Europe/Moscow
```

- `ADMIN_USER_ID` **обязателен**: числовой Telegram ID главного администратора, один номер. Без него бот не стартует и напишет ошибку конфигурации.
- `ACCESS_REQUEST_COOLDOWN_MINUTES` — необязательно: через сколько минут после отказа, ограничения или блокировки можно запросить доступ, по умолчанию 5.
- `TZ` — часовой пояс, в котором в карточках показывается время напоминаний. В контейнере по умолчанию UTC, поэтому укажите свой пояс (например, `Europe/Moscow`).
- `DB_PATH` в `.env` указывать не нужно: `docker-compose.yml` всегда задаёт `/app/data/ideas.db` (это `/var/lib/idea-bot/ideas.db` на хосте).

Ограничьте права:

```bash
sudo chmod 600 .env
```

## 5. Первый запуск

```bash
cd /opt/notes_with_a_reminder_bot
sudo docker compose up -d --build
sudo docker compose logs -f --tail=100 bot
```

В логах должно появиться `Бот @<username> запущен` (предупреждение `ExperimentalWarning: SQLite…` — нормально). `Ctrl+C` выходит из просмотра логов, контейнер продолжает работать. Проверка статуса: `sudo docker compose ps`.

Важно: на один `BOT_TOKEN` должен работать только один экземпляр бота. Остановите локального бота, прежде чем запускать серверного, иначе Telegram вернёт `409 Conflict`.

### Перенос текущей базы с компьютера

Если нужно сохранить уже записанные идеи и напоминания:

1. Остановите локального бота.
2. Скопируйте базу на сервер (пример для PowerShell):
   ```powershell
   scp C:\projects\notes_with_a_reminder_bot\data\ideas.db root@ВАШ_СЕРВЕР:/var/lib/idea-bot/ideas.db
   ```
3. На сервере выдайте права и запустите контейнер:
   ```bash
   sudo chown 1000:1000 /var/lib/idea-bot/ideas.db
   sudo chmod 640 /var/lib/idea-bot/ideas.db
   sudo docker compose up -d
   ```
4. В логах видно, что бот запустился. Старая база без номера версии схемы автоматически получит все миграции без потери данных. Пользователь, записанный в этой базе раньше, сохранит доступ.

## 6. Обновление «наживую»

### Переход на `ADMIN_USER_ID`

Один раз, **до** обновления:

1. Добавьте в `.env` строку `ADMIN_USER_ID=<ваш числовой Telegram ID>`. Без неё новый бот не запустится и контейнер будет перезапускаться с ошибкой.
2. Строку `ALLOWED_USER_IDS` пока не удаляйте: новая версия её не читает, а прежней она нужна при откате. Перечисленные в ней люди в базу не переносятся.
3. Проверьте, кто записан в базе: после обновления доступ получит каждый из этого списка.
   ```bash
   sudo docker compose exec bot node -e "const { DatabaseSync } = require('node:sqlite'); console.log(new DatabaseSync('/app/data/ideas.db').prepare('SELECT telegram_id FROM allowed_users').all())"
   ```
   Пустой список или только ваш ID — всё в порядке. Чужой ID (мог попасть с базой, перенесённой с компьютера) удалите до обновления. После обновления его можно только заблокировать: `/admin`, «Пользователи».
4. Убедитесь, что контейнер работает (`sudo docker compose ps`): иначе `deploy.sh` обновит базу без бэкапа.
5. Обновите бота командой ниже, проверьте, что в выводе есть `Бэкап создан`, и отправьте боту `/start`.
6. Скопируйте этот бэкап в отдельное место: копии старше 14 дней в каталоге бэкапов удаляются.
7. После следующего релиза удалите `ALLOWED_USER_IDS` из `.env`.

### Смена главного администратора

Измените `ADMIN_USER_ID` в `.env` и выполните `sudo docker compose up -d`. Команда `docker compose restart` новое значение из `.env` не подхватит. Прежний главный администратор останется обычным пользователем.

### Команда обновления

```bash
cd /opt/notes_with_a_reminder_bot
sudo bash deploy/deploy.sh
```

Скрипт делает по шагам:

1. онлайн-бэкап базы в `/var/lib/idea-bot/backups/` (пока старый контейнер работает);
2. `git pull --ff-only origin main`;
3. `docker compose build --pull bot` — новый образ собирается, пока старый контейнер продолжает обслуживать Telegram;
4. `docker compose up -d --remove-orphans` — контейнер пересоздаётся, бот стартует и применяет миграции БД.

Простой — несколько секунд. Пока бот перезапускается, Telegram придерживает обновления; просроченные напоминания доставляются сразу после старта. Незавершённый ввод `/add` или срока напоминания (состояние диалога в памяти) при перезапуске теряется — это известное ограничение `TD-02` в `TECH_DEBT.md`.

Перед обновлением убедитесь, что тесты прошли в GitHub Actions (workflow `CI` запускается на каждый push в `main`).

### Откат

```bash
cd /opt/notes_with_a_reminder_bot
git log --oneline -5
sudo git checkout <нужный-коммит>
sudo docker compose up -d --build
```

Если новая версия успела изменить схему БД, код старой версии откажется работать с базой новее себя (`Версия БД (N) новее, чем понимает код бота`). В этом случае восстановите базу из бэкапа, сделанного перед обновлением (см. ниже), либо верните код новой версии. После отката верните ветку: `sudo git checkout main`.

Откат на версию без `ADMIN_USER_ID` требует восстановить копию базы, сделанную перед обновлением, и иметь в `.env` строку `ALLOWED_USER_IDS`: без неё прежний код в production не запустится. Идеи и напоминания, созданные после этой копии, при восстановлении пропадут.

## 7. Бэкапы и восстановление

Ручной бэкап (без остановки бота):

```bash
cd /opt/notes_with_a_reminder_bot
sudo bash deploy/backup.sh
```

Бэкап делается через `VACUUM INTO` внутри контейнера — это консистентный снимок SQLite на работающей базе. Файлы лежат в `/var/lib/idea-bot/backups/ideas-ГГГГММДДTЧЧММССZ.db`; копии старше 14 дней удаляются (можно изменить `KEEP_DAYS`).

Ежедневный бэкап по расписанию (cron, запуск от root):

```bash
sudo crontab -e
```

```cron
15 4 * * * cd /opt/notes_with_a_reminder_bot && ./deploy/backup.sh >> /var/log/idea-bot-backup.log 2>&1
```

Бэкапы лежат на том же диске, что и база, поэтому периодически копируйте их на другой сервер или в объектное хранилище (`scp`, `rsync`, `rclone`). Перед каждым обновлением `deploy.sh` делает отдельный бэкап автоматически.

Восстановление из бэкапа:

```bash
cd /opt/notes_with_a_reminder_bot
sudo docker compose stop bot
sudo cp /var/lib/idea-bot/ideas.db /var/lib/idea-bot/ideas.db.before-restore
sudo cp /var/lib/idea-bot/backups/ideas-ГГГГММДДTЧЧММССZ.db /var/lib/idea-bot/ideas.db
sudo rm -f /var/lib/idea-bot/ideas.db-wal /var/lib/idea-bot/ideas.db-shm
sudo chown 1000:1000 /var/lib/idea-bot/ideas.db
sudo chmod 640 /var/lib/idea-bot/ideas.db
sudo docker compose start bot
```

## 8. Логи и диагностика

```bash
cd /opt/notes_with_a_reminder_bot
sudo docker compose ps                      # статус контейнера
sudo docker compose logs -f --tail=100 bot  # логи (ротация: 3 файла по 10 МБ)
sudo docker compose restart bot             # перезапуск без пересборки; изменения .env не подхватывает
```

- `409 Conflict` в логах — запущен второй экземпляр бота с тем же токеном.
- `Ошибка конфигурации: …` — проверьте `.env` (обычно забыт `ADMIN_USER_ID` или пустой `BOT_TOKEN`).
- `Версия БД (N) новее, чем понимает код бота` — код старше базы; обновите код или восстановите бэкап.
- Контейнер постоянно перезапускается — смотрите `docker compose logs --tail=200 bot`; после исправления причины `docker compose up -d`.

Данные из bind-mount `/var/lib/idea-bot` не удаляются командами `docker compose down`, `docker compose down --rmi all` и пересборкой образа. `docker compose down -v` тоже безопасен, потому что именованных volume нет, но для чистоты используйте `down` без `-v`.
