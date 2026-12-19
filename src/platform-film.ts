import { isMutationId } from "./core/ledger";

/** Internal Workshop records. Only the reservation reference crosses HTTP. */
export type FilmCharge = { jobId: string; created: number; maxMicros: number };
export type FilmConfirmation = FilmCharge & { confirmed: true };
export type FilmResult = { status: "closed" | "duplicate" | "stale" };
export type FilmReservation = {
  jobId: string;
  created: number;
  version: string;
};
export type FilmApproval = FilmReservation & { confirmed: true };

function confirmed(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const body = value as Record<string, unknown>;
  return (
    Object.keys(body).length === 4 &&
    body.confirmed === true &&
    isMutationId(body.jobId) &&
    typeof body.created === "number" &&
    Number.isSafeInteger(body.created) &&
    body.created > 0
  );
}

export function isFilmApproval(body: unknown): body is FilmApproval {
  return (
    confirmed(body) &&
    typeof body.version === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(body.version)
  );
}

export function isFilmConfirmation(body: unknown): body is FilmConfirmation {
  return (
    confirmed(body) &&
    typeof body.maxMicros === "number" &&
    Number.isSafeInteger(body.maxMicros) &&
    body.maxMicros > 0
  );
}
