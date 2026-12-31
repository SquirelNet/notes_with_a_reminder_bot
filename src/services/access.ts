import type { AccessRepository, AccessRequest, Profile } from '../db/access.ts';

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

  isAllowed(userId: number): boolean {
    return this.accessRepo.isUser(userId);
  }

  isAdmin(userId: number): boolean {
    return this.accessRepo.listAdminIds().includes(userId);
  }

  requestAccess(profile: Profile): RequestAccessResult {
    if (this.accessRepo.hasPendingRequest(profile.telegramId)) return { kind: 'pending' };

    const minutesLeft = this.cooldownLeft(this.accessRepo.lastRejectedAt(profile.telegramId));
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
