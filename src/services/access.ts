import type { AccessRepository } from '../db/access.ts';

/**
 * Правило доступа к боту:
 * - если ALLOWED_USER_IDS задан, пускаем только пользователей из него;
 * - иначе пускаем только владельца, назначенного при первом /start.
 */
export class AccessService {
  private readonly allowedUserIds: readonly number[];
  private readonly accessRepo: AccessRepository;

  constructor(allowedUserIds: readonly number[], accessRepo: AccessRepository) {
    this.allowedUserIds = [...allowedUserIds];
    this.accessRepo = accessRepo;
  }

  isAllowlistConfigured(): boolean {
    return this.allowedUserIds.length > 0;
  }

  isAllowed(userId: number): boolean {
    if (this.allowedUserIds.length > 0) {
      return this.allowedUserIds.includes(userId);
    }
    return this.accessRepo.getOwner() === userId;
  }

  /**
   * При пустом allowlist назначает первого пользователя владельцем.
   * При заданном allowlist ничего не делает. Возвращает true, если владелец назначен этим вызовом.
   */
  claimOwnershipIfUnconfigured(userId: number): boolean {
    if (this.allowedUserIds.length > 0) return false;
    return this.accessRepo.setOwner(userId);
  }
}
