import type { AccessRepository } from '../db/access.ts';

/**
 * Правило доступа к боту: пускаем только тех, кто записан пользователем в базе.
 */
export class AccessService {
  private readonly accessRepo: AccessRepository;

  constructor(accessRepo: AccessRepository) {
    this.accessRepo = accessRepo;
  }

  isAllowed(userId: number): boolean {
    return this.accessRepo.isUser(userId);
  }
}
