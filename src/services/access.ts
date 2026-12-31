import type { AccessRepository, AccessRequest, Profile, UserAccess } from '../db/access.ts';

/** Уровень доступа любого человека; 'none' у тех, кого нет в базе. */
export type AccessLevel = UserAccess | 'none';

export type RequestAccessResult =
  | { kind: 'created'; request: AccessRequest }
  | { kind: 'pending' }
  | { kind: 'cooldown'; minutesLeft: number };

export interface AccessServiceOptions {
  /** Пауза перед повторным запросом в минутах. */
  cooldownMinutes: number;
  now: () => Date;
}

/**
 * Правила доступа к боту: кого пускаем, кто администратор и когда можно просить доступ.
 */
export class AccessService {
  private readonly accessRepo: AccessRepository;
  private readonly options: AccessServiceOptions;

  constructor(accessRepo: AccessRepository, options: AccessServiceOptions) {
    this.accessRepo = accessRepo;
    this.options = options;
  }

  levelOf(userId: number): AccessLevel {
    return this.accessRepo.getUser(userId)?.access ?? 'none';
  }

  isAdmin(userId: number): boolean {
    return this.accessRepo.getUser(userId)?.isAdmin ?? false;
  }

  isMainAdmin(userId: number): boolean {
    return this.accessRepo.getUser(userId)?.isMainAdmin ?? false;
  }

  /** Менять доступ можно только обычным пользователям, администраторов сначала снимают. */
  canModerate(targetId: number): boolean {
    return this.accessRepo.getUser(targetId) !== null && !this.isAdmin(targetId);
  }

  requestAccess(profile: Profile): RequestAccessResult {
    if (this.accessRepo.hasPendingRequest(profile.telegramId)) return { kind: 'pending' };

    // Пауза идёт от последнего события: отказа, ограничения или блокировки.
    const events = [
      this.accessRepo.lastRejectedAt(profile.telegramId),
      this.accessRepo.getUser(profile.telegramId)?.accessChangedAt ?? null,
    ];
    const minutesLeft = Math.max(...events.map((at) => this.cooldownLeft(at)));
    if (minutesLeft > 0) return { kind: 'cooldown', minutesLeft };

    return { kind: 'created', request: this.accessRepo.createRequest(profile) };
  }

  private cooldownLeft(sinceIso: string | null): number {
    if (sinceIso === null) return 0;
    const { cooldownMinutes, now } = this.options;
    const passedMinutes = (now().getTime() - new Date(sinceIso).getTime()) / 60_000;
    // Если часы сервера перевели назад, ждать дольше самой паузы не заставляем.
    return Math.min(cooldownMinutes, Math.max(0, Math.ceil(cooldownMinutes - passedMinutes)));
  }
}
