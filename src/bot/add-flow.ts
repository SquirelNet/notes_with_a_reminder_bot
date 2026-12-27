export const ADD_TITLE_MAX_LENGTH = 200;
export const ADD_DESCRIPTION_MAX_LENGTH = 3500;

export type AddFlowState =
  | { step: 'title' }
  | { step: 'description'; title: string };

/**
 * Состояние пошагового ввода идеи (`/add`) в памяти процесса.
 * Хранится отдельно для каждого пользователя и теряется при перезапуске бота.
 */
export class AddFlow {
  private readonly states = new Map<number, AddFlowState>();

  start(userId: number): void {
    this.states.set(userId, { step: 'title' });
  }

  get(userId: number): AddFlowState | undefined {
    return this.states.get(userId);
  }

  has(userId: number): boolean {
    return this.states.has(userId);
  }

  advanceToDescription(userId: number, title: string): boolean {
    const state = this.states.get(userId);
    if (state === undefined || state.step !== 'title') return false;
    this.states.set(userId, { step: 'description', title });
    return true;
  }

  clear(userId: number): boolean {
    return this.states.delete(userId);
  }
}
