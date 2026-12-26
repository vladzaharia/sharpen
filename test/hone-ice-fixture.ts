import type { Core } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import type { Env } from "../src/env";
import { saveSpSettings } from "../src/stick-puck/settings";
import type { Session, WeekSnapshot } from "../src/stick-puck/types";
import { seattleStatuses } from "./stick-puck-fixtures";

export const iceNow = Date.parse("2026-12-20T21:45:00-08:00") / 1000;

export function icePolicy() {
  return {
    HONE_PROCESSING: "on",
    HONE_LIVEBARN_EMAIL: "test-only@example.invalid",
    HONE_LIVEBARN_PASSWORD: "test-only-password",
    HONE_OPENAI_API_KEY: "synthetic-review",
  } as Partial<Env>;
}

export function iceSchedule(core: Core, adjust?: (s: Session[]) => Session[]) {
  const { sql } = core.storage;
  const channelId = "100000000000000777",
    dropInChannelId = "100000000000000778";
  saveSpSettings(
    sql,
    { area: "seattle", channelId, dropInChannelId },
    "test",
    iceNow * 1000,
  );
  recordVerified(core.storage, [channelId, dropInChannelId]);
  const sessions: Session[] = [
    {
      kind: "stick-puck",
      ref: "p",
      rinkId: "kraken",
      surface: "Rink 2",
      startsAt: iceNow - 5700,
      endsAt: iceNow - 4500,
    },
    {
      kind: "drop-in",
      ref: "d",
      name: "Lunch hockey",
      rinkId: "kraken",
      surface: "Rink 2",
      startsAt: iceNow - 16200,
      endsAt: iceNow - 15000,
    },
  ];
  const snapshot: WeekSnapshot = {
    from: "2026-12-14",
    version: "1",
    sessions: adjust ? adjust(sessions) : sessions,
    rinks: seattleStatuses(iceNow * 1000),
  };
  sql.exec(
    "INSERT OR REPLACE INTO sp_weeks VALUES (?,?,?,?,?)",
    "seattle",
    snapshot.from,
    JSON.stringify(snapshot),
    snapshot.version,
    iceNow * 1000,
  );
}
