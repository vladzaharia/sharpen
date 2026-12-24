import { waitUntil } from "cloudflare:workers";
import { FIRST_RELEASE } from "./core/app-versions";
import { nativeClient } from "./core/native-client";
import { platformOperators } from "./core/platform-operators";
import type { Env } from "./env";

// The highest build this instance has already passed on, for each app.
const noted = new Map<string, number>();

/**
 * The newest iOS build is the highest one the platform administrator has used while signed in:
 * anyone else's word for it can be made up. Called where the session is already read.
 */
export function noteOperatorBuild(
  request: Request,
  env: Env,
  session: { id: string; audience?: string },
) {
  if (session.audience || !platformOperators(env).has(session.id)) return;
  const client = nativeClient(request.headers.get("User-Agent") ?? "");
  const build = client?.build ?? 0;
  if (
    client?.platform !== "iOS" ||
    build < FIRST_RELEASE ||
    build <= (noted.get(client.product) ?? 0)
  )
    return;
  const { product } = client;
  noted.set(product, build);
  waitUntil(
    env.WORKSHOPS.getByName("member-directory")
      .platformSeeBuild(product, build)
      .catch(() => void noted.delete(product)),
  );
}
