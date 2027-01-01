import type { Bot, Context } from 'grammy';

import type { AccessRepository, AccessRequest, UserAccess } from '../db/access.ts';
import type { AccessService } from '../services/access.ts';
import type { AddFlow } from './add-flow.ts';
import {
  ADMIN_MENU_CALLBACK,
  ADMIN_REQUESTS_CALLBACK,
  ADMIN_USERS_CALLBACK,
  ROLE_CANDIDATES_CALLBACK,
  ROLE_LIST_CALLBACK,
  accessActionRows,
  backRow,
  pageRows,
  requestButton,
  requestCard,
  requestDecisionKeyboard,
  roleActionRows,
  userButton,
  userCard,
} from './admin-views.ts';
import { isMessageNotModifiedError } from './handlers.ts';
import { notify } from './notify.ts';
import type { ReminderFlow } from './reminder-flow.ts';
import * as texts from './texts.ts';
import type { InlineKeyboardButton } from './views.ts';

export interface AdminDeps {
  access: AccessService;
  accessRepo: AccessRepository;
  addFlow: AddFlow;
  reminderFlow: ReminderFlow;
}

/** Обработчик кнопки: получает ID администратора и число из данных кнопки. */
type AdminAction = (ctx: Context, adminId: number, value: number) => Promise<void>;

const ACCESS_NOTICES: Readonly<Record<UserAccess, string>> = {
  full: texts.ACCESS_GRANTED_TEXT,
  restricted: texts.ACCESS_RESTRICTED_TEXT,
  blocked: texts.ACCESS_BLOCKED_TEXT,
};

const ADMIN_CALLBACK = /^(?:admin|req|user|role):/;
/** Кнопки раздела «Администраторы», доступного только главному. */
const MAIN_ADMIN_PREFIX = 'role:';

/**
 * Отвечает на нажатие кнопки. Telegram не принимает ответ на давнее нажатие; само действие
 * из-за этого прерывать нельзя, иначе администратор не увидит его результат.
 */
async function answer(
  ctx: Context,
  options?: { text: string; show_alert?: boolean },
): Promise<void> {
  try {
    await ctx.answerCallbackQuery(options);
  } catch (error) {
    console.error('Не удалось ответить на нажатие кнопки:', error);
  }
}

/**
 * Команда `/admin` и кнопки управления доступом. Права проверяются при каждом нажатии:
 * кнопки остаются в старых сообщениях и после того, как человек перестал быть администратором.
 */
export function registerAdminHandlers(bot: Bot, deps: AdminDeps): void {
  const { access, accessRepo, addFlow, reminderFlow } = deps;

  async function show(ctx: Context, text: string, rows: InlineKeyboardButton[][]): Promise<void> {
    const options = { reply_markup: { inline_keyboard: rows } };
    if (ctx.callbackQuery?.message !== undefined) {
      try {
        await ctx.editMessageText(text, options);
        return;
      } catch (error) {
        if (isMessageNotModifiedError(error)) return;
      }
    }
    await ctx.reply(text, options);
  }

  async function showMenu(ctx: Context, adminId: number): Promise<void> {
    const pending = accessRepo.listPendingRequests().length;
    const users = accessRepo.listUsers().length;
    await show(ctx, texts.ADMIN_MENU_TEXT, [
      [{ text: `🔑 Запросы (${pending})`, callback_data: `${ADMIN_REQUESTS_CALLBACK}:0` }],
      [{ text: `👥 Пользователи (${users})`, callback_data: `${ADMIN_USERS_CALLBACK}:0` }],
      ...(access.isMainAdmin(adminId)
        ? [[{ text: '🛡 Администраторы', callback_data: `${ROLE_LIST_CALLBACK}:0` }]]
        : []),
    ]);
  }

  const showRequests: AdminAction = async (ctx, _adminId, page) => {
    await answer(ctx);
    const pending = accessRepo.listPendingRequests();
    await show(
      ctx,
      pending.length === 0 ? texts.NO_REQUESTS_TEXT : texts.requestsTitle(pending.length),
      [
        ...pageRows(pending, page, ADMIN_REQUESTS_CALLBACK, requestButton),
        backRow('Меню', ADMIN_MENU_CALLBACK),
      ],
    );
  };

  const backToRequests = backRow('К запросам', `${ADMIN_REQUESTS_CALLBACK}:0`);

  function cardOf(request: AccessRequest): string {
    return requestCard(request, access.levelOf(request.telegramId));
  }

  async function answerAlreadyDecided(ctx: Context, requestId: number): Promise<void> {
    await answer(ctx, { text: texts.REQUEST_ALREADY_DECIDED_TEXT });
    const request = accessRepo.getRequest(requestId);
    if (request === null) return;
    await show(ctx, `${cardOf(request)}\n\n${texts.requestOutcome(request.status)}`, [
      backToRequests,
    ]);
  }

  const showRequest: AdminAction = async (ctx, _adminId, requestId) => {
    const request = accessRepo.getRequest(requestId);
    if (request === null || request.status !== 'pending') {
      await answerAlreadyDecided(ctx, requestId);
      return;
    }
    await answer(ctx);
    await show(ctx, cardOf(request), [...requestDecisionKeyboard(requestId), backToRequests]);
  };

  function decide(decision: 'approved' | 'rejected'): AdminAction {
    return async (ctx, adminId, requestId) => {
      const request = accessRepo.decideRequest(requestId, decision, adminId);
      if (request === null) {
        await answerAlreadyDecided(ctx, requestId);
        return;
      }

      const delivered = await notify(
        ctx.api,
        request.telegramId,
        decision === 'approved' ? texts.ACCESS_GRANTED_TEXT : texts.ACCESS_REJECTED_TEXT,
      );
      const outcome = texts.requestOutcome(decision);
      await answer(ctx, { text: outcome });
      await show(
        ctx,
        [cardOf(request), '', outcome, ...(delivered ? [] : [texts.NOT_DELIVERED_TEXT])].join(
          '\n',
        ),
        [backToRequests],
      );
    };
  }

  const showUsers: AdminAction = async (ctx, _adminId, page) => {
    await answer(ctx);
    const users = accessRepo.listUsers();
    await show(ctx, texts.usersTitle(users.length), [
      ...pageRows(users, page, ADMIN_USERS_CALLBACK, (user) => userButton(user)),
      backRow('Меню', ADMIN_MENU_CALLBACK),
    ]);
  };

  /** Показывает карточку пользователя; note добавляется под ней. */
  async function showUserCard(ctx: Context, userId: number, note?: string): Promise<void> {
    const user = accessRepo.getUser(userId);
    if (user === null) return;
    const text = note === undefined ? userCard(user) : `${userCard(user)}\n\n${note}`;
    await show(ctx, text, [
      ...(access.canModerate(userId) ? accessActionRows(user) : []),
      backRow('К пользователям', `${ADMIN_USERS_CALLBACK}:0`),
    ]);
  }

  const showUser: AdminAction = async (ctx, _adminId, userId) => {
    if (accessRepo.getUser(userId) === null) {
      await answer(ctx, { text: texts.USER_NOT_FOUND_TEXT });
      return;
    }
    await answer(ctx);
    await showUserCard(ctx, userId);
  };

  function setAccess(level: UserAccess): AdminAction {
    return async (ctx, adminId, userId) => {
      if (!access.canModerate(userId)) {
        await answer(ctx, { text: texts.CANNOT_MODERATE_TEXT, show_alert: true });
        return;
      }
      if (!accessRepo.setAccess(userId, level, adminId)) {
        await answer(ctx, { text: texts.STATUS_UNCHANGED_TEXT });
        await showUserCard(ctx, userId);
        return;
      }

      // Начатый ввод не должен продолжиться, когда доступ вернут.
      addFlow.clear(userId);
      reminderFlow.clear(userId);
      const delivered = await notify(ctx.api, userId, ACCESS_NOTICES[level]);
      await answer(ctx);
      await showUserCard(ctx, userId, delivered ? undefined : texts.NOT_DELIVERED_TEXT);
    };
  }

  const showAdmins: AdminAction = async (ctx, _adminId, page) => {
    await answer(ctx);
    const admins = accessRepo.listUsers().filter((user) => user.isAdmin);
    await show(ctx, texts.adminsTitle(admins.length), [
      ...pageRows(admins, page, ROLE_LIST_CALLBACK, (user) => userButton(user, 'role:show')),
      [{ text: '➕ Назначить', callback_data: `${ROLE_CANDIDATES_CALLBACK}:0` }],
      backRow('Меню', ADMIN_MENU_CALLBACK),
    ]);
  };

  const backToAdmins = backRow('К администраторам', `${ROLE_LIST_CALLBACK}:0`);

  const showCandidates: AdminAction = async (ctx, _adminId, page) => {
    await answer(ctx);
    const candidates = accessRepo
      .listUsers()
      .filter((user) => !user.isAdmin && user.access === 'full');
    await show(ctx, candidates.length === 0 ? texts.NO_CANDIDATES_TEXT : texts.CANDIDATES_TITLE, [
      ...pageRows(candidates, page, ROLE_CANDIDATES_CALLBACK, (user) =>
        userButton(user, 'role:show'),
      ),
      backToAdmins,
    ]);
  };

  async function showRoleCard(ctx: Context, userId: number, note?: string): Promise<void> {
    const user = accessRepo.getUser(userId);
    if (user === null) return;
    const text = note === undefined ? userCard(user) : `${userCard(user)}\n\n${note}`;
    await show(ctx, text, [...roleActionRows(user), backToAdmins]);
  }

  const showRole: AdminAction = async (ctx, _adminId, userId) => {
    if (accessRepo.getUser(userId) === null) {
      await answer(ctx, { text: texts.USER_NOT_FOUND_TEXT });
      return;
    }
    await answer(ctx);
    await showRoleCard(ctx, userId);
  };

  function setAdmin(isAdmin: boolean): AdminAction {
    return async (ctx, _adminId, userId) => {
      if (!accessRepo.setAdmin(userId, isAdmin)) {
        const user = accessRepo.getUser(userId);
        const unchanged = user !== null && !user.isMainAdmin && user.isAdmin === isAdmin;
        await answer(ctx, {
          text: unchanged ? texts.roleUnchangedText(isAdmin) : texts.CANNOT_CHANGE_ROLE_TEXT,
          show_alert: true,
        });
        await showRoleCard(ctx, userId);
        return;
      }
      const delivered = await notify(
        ctx.api,
        userId,
        isAdmin ? texts.ADMIN_GRANTED_TEXT : texts.ADMIN_REVOKED_TEXT,
      );
      await answer(ctx);
      await showRoleCard(ctx, userId, delivered ? undefined : texts.NOT_DELIVERED_TEXT);
    };
  }

  const actions: Readonly<Record<string, AdminAction>> = {
    'admin:requests': showRequests,
    'admin:request': showRequest,
    'req:approve': decide('approved'),
    'req:reject': decide('rejected'),
    'admin:users': showUsers,
    'admin:user': showUser,
    'user:restore': setAccess('full'),
    'user:restrict': setAccess('restricted'),
    'user:block': setAccess('blocked'),
    'role:list': showAdmins,
    'role:candidates': showCandidates,
    'role:show': showRole,
    'role:grant': setAdmin(true),
    'role:revoke': setAdmin(false),
  };

  bot.command('admin', async (ctx) => {
    const userId = ctx.from?.id;
    if (userId === undefined) return;
    addFlow.clear(userId);
    reminderFlow.clear(userId);

    if (!access.isAdmin(userId)) {
      await ctx.reply(texts.ADMIN_ONLY_TEXT);
    } else if (ctx.chat.type !== 'private') {
      await ctx.reply(texts.ADMIN_PRIVATE_ONLY_TEXT);
    } else {
      await showMenu(ctx, userId);
    }
  });

  bot.callbackQuery(ADMIN_CALLBACK, async (ctx) => {
    const userId = ctx.from.id;
    if (!access.isAdmin(userId)) {
      await answer(ctx, { text: texts.ADMIN_ONLY_TEXT, show_alert: true });
      return;
    }

    const data = ctx.callbackQuery.data;
    if (data.startsWith(MAIN_ADMIN_PREFIX) && !access.isMainAdmin(userId)) {
      await answer(ctx, { text: texts.MAIN_ADMIN_ONLY_TEXT, show_alert: true });
      return;
    }
    if (data === ADMIN_MENU_CALLBACK) {
      await answer(ctx);
      await showMenu(ctx, userId);
      return;
    }

    const match = /^([a-z]+:[a-z]+):(\d{1,16})$/.exec(data);
    const action = match === null ? undefined : actions[match[1]];
    if (match === null || action === undefined) {
      await answer(ctx, { text: texts.UNKNOWN_ACTION_TEXT });
      return;
    }
    await action(ctx, userId, Number(match[2]));
  });
}
