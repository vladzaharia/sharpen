export class InputError extends Error {
  /** The form field that caused the refusal, when one did. */
  field?: string;
  constructor(message: string, field?: string) {
    super(message);
    this.name = "InputError";
    this.field = field;
  }
}
