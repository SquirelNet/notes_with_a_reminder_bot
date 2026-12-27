export interface ReminderFlowState {
  ideaId: number;
}

/**
 * Ожидание срока напоминания для идеи: пользователь нажал «⏰ Напомнить»
 * на карточке и ещё не ввёл срок. Хранится в памяти процесса.
 */
export class ReminderFlow {
  private readonly states = new Map<number, ReminderFlowState>();

  start(userId: number, ideaId: number): void {
    this.states.set(userId, { ideaId });
  }

  get(userId: number): ReminderFlowState | undefined {
    return this.states.get(userId);
  }

  has(userId: number): boolean {
    return this.states.has(userId);
  }

  clear(userId: number): boolean {
    return this.states.delete(userId);
  }
}
