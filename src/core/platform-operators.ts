import type { Env } from "../env";
import { isSnowflake } from "../protocol";

/** The Discord user ids in `PLATFORM_OPERATORS`, read from the secret on every request. Empty or absent means nobody. */
export const platformOperators = (env: Pick<Env, "PLATFORM_OPERATORS">) =>
  new Set(
    (env.PLATFORM_OPERATORS ?? "")
      .split(/[\s,]+/)
      .filter((id) => isSnowflake(id)),
  );
