import type { Core } from "../src/core/module";
import { recordVerified } from "../src/core/slots";
import type { Env } from "../src/env";
import { saveSpSettings } from "../src/stick-puck/settings";
import type { Session, WeekSnapshot } from "../src/stick-puck/types";
import { seattleStatuses } from "./stick-puck-fixtures";

export const iceNow = Date.parse("2026-12-20T21:45:00-08:00") / 1000;

export function icePolicy(guildId: string, teamId: string) {
  return {
    HONE_PROCESSING: "on",
    HONE_LIVEBARN_EMAIL: "test-only@example.invalid",
    HONE_LIVEBARN_PASSWORD: "test-only-password",
    HONE_OPENAI_API_KEY: "synthetic-review",
    HONE_VIDEO_POLICY: JSON.stringify([
      {
        guildId,
        teamId,
        month: "2026-12",
        verified: true,
        fixedMicros: 0,
        subscriptionMicros: 0,
        perGameMicros: 10000,
        perDownloadMicros: 2000,
        perIngestMicros: 5000,
        perAttemptMicros: 2_440_000,
        perFeedHourMicros: 400000,
        openaiMicros: 100000000,
        downloads: 24,
        downloadMinutes: 720,
        footageMinutes: 960,
      },
    ]),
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
      startsAt: iceNow - 5400,
      endsAt: iceNow - 2700,
    },
    {
      kind: "drop-in",
      ref: "d",
      name: "Lunch hockey",
      rinkId: "kraken",
      surface: "Rink 2",
      startsAt: iceNow - 15300,
      endsAt: iceNow - 12600,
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
