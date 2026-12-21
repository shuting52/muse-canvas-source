// Shared error type for the standalone action client.
//
// Kept in its own module so the localStorage-backed canvas store
// (`./localStore.ts`) and the action transport (`./backend.ts`) can both throw
// the same `ActionError` without a circular import.

export class ActionError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ActionError";
    this.status = status;
    if (code) this.code = code;
  }
}
