import type { Env } from "../env";

/** The oldest build of one app on one system that may still be used; null lets every build in. */
export async function oldestBuild(
  _env: Env,
  _product: string,
  _platform: string,
): Promise<number | null> {
  return null;
}
