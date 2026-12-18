import { isMutationId } from "./core/ledger";

/** The only analysis details visible to a platform operator. */
export type FilmCharge = { jobId: string; created: number; maxMicros: number };
export type FilmConfirmation = FilmCharge & { confirmed: true };
export type FilmResult = { status: "closed" | "duplicate" | "stale" };

export function isFilmConfirmation(value: unknown): value is FilmConfirmation {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const body = value as Record<string, unknown>;
  return (
    Object.keys(body).length === 4 &&
    body.confirmed === true &&
    isMutationId(body.jobId) &&
    typeof body.created === "number" &&
    Number.isSafeInteger(body.created) &&
    body.created > 0 &&
    typeof body.maxMicros === "number" &&
    Number.isSafeInteger(body.maxMicros) &&
    body.maxMicros > 0
  );
}
