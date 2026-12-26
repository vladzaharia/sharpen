/** The events Discord sends about the application itself, signed with its key. */

import { verifyDiscordRequest } from "../discord";
import type { Env } from "../env";
import { bodyText } from "../request-body";
import { cleanServerName } from "../server-name";

/** A retry comes up to ten minutes later; the receipt makes a repeat count once. */
const SIGNATURE_AGE = 15 * 60_000;
const EVENT_AGE = 60 * 60_000;
const ANSWER_WITHIN = 2000;

type Sent = {
  type?: unknown;
  application_id?: unknown;
  event?: {
    type?: unknown;
    timestamp?: unknown;
    data?: {
      integration_type?: unknown;
      scopes?: unknown;
      user?: { id?: unknown; bot?: unknown };
      guild?: { id?: unknown; name?: unknown };
    };
  };
};

const snowflake = (value: unknown): value is string =>
  typeof value === "string" && /^\d{17,20}$/.test(value);

/** Who added the bot to which server, or null for everything else. */
function added(sent: Sent, now: number) {
  const { event } = sent;
  if (sent.type !== 1 || event?.type !== "APPLICATION_AUTHORIZED") return null;
  const data = event.data;
  const stamp = String(event.timestamp);
  // Discord writes the time in UTC, with or without saying so.
  const at = Date.parse(
    /(Z|[+-]\d\d:?\d\d)$/.test(stamp) ? stamp : `${stamp}Z`,
  );
  const guildId = data?.guild?.id;
  const userId = data?.user?.id;
  if (
    data?.integration_type !== 0 ||
    !Array.isArray(data.scopes) ||
    !data.scopes.includes("bot") ||
    !snowflake(guildId) ||
    !snowflake(userId) ||
    data.user?.bot ||
    !(now - at <= EVENT_AGE)
  )
    return null;
  return { guildId, userId, server: cleanServerName(data.guild?.name) };
}

export async function discordEvent(
  request: Request,
  env: Env,
): Promise<Response> {
  const answer = (status: number) => new Response(null, { status });
  if (request.method !== "POST") return answer(405);
  let body: string;
  try {
    body = await bodyText(request);
  } catch {
    return answer(413);
  }
  if (!env.DISCORD_APPLICATION_ID || !env.DISCORD_PUBLIC_KEY)
    return answer(503);
  if (
    !(await verifyDiscordRequest(
      request,
      body,
      env.DISCORD_PUBLIC_KEY,
      Date.now(),
      SIGNATURE_AGE,
    ))
  )
    return answer(401);
  let sent: Sent | null;
  try {
    sent = JSON.parse(body);
  } catch {
    return answer(204);
  }
  if (sent?.type === 0) return answer(204);
  if (sent?.application_id !== env.DISCORD_APPLICATION_ID) return answer(403);
  const hello = added(sent, Date.now());
  if (!hello) return answer(204);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      env.WORKSHOPS.getByName(hello.guildId).sharpenAdded(
        hello.guildId,
        hello.userId,
        hello.server,
        new URL(request.url).origin,
      ),
      new Promise((_, reject) => {
        timer = setTimeout(reject, ANSWER_WITHIN);
      }),
    ]);
  } catch {
    console.error(JSON.stringify({ event: "discord_welcome_failed" }));
    return answer(503);
  } finally {
    clearTimeout(timer);
  }
  return answer(204);
}
