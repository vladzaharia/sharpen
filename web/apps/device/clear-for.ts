import type { ApiError } from "../../client";
import { accessLost } from "../../query-client";
import type { ClearOptions } from "./bridge";

/** What a failed read of the plan takes from the phone: only a refusal of ours that takes access away changes what it holds. */
export const clearFor = (
  error: unknown,
  scope: string,
): ClearOptions | undefined =>
  accessLost(error)
    ? { revoked: (error as ApiError).status !== 401, scope }
    : undefined;
