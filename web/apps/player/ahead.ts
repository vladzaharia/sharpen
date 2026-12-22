import { Temporal } from "@js-temporal/polyfill";
import {
  type EnabledModules,
  moduleOn,
} from "../../../src/core/module-registry";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { serversQuery } from "../../client";
import type { Plan } from "../../offline/fill";
import { calendarDay, calendarRange } from "../calendar/dates";
import { gameQuery, homeQuery, scheduleQuery } from "./api";

/** Games are kept in full this far ahead, in seconds. */
const GAMES_AHEAD = 14 * 24 * 60 * 60;

/** The kinds of plans Stride's calendar asks for. */
export const scheduleTypes = (scope: EnabledModules) =>
  [
    ...(moduleOn(scope, "team") ? ["game", "event"] : []),
    ...(moduleOn(scope, "sharpening") ? ["sharpening"] : []),
  ].join(",");

/** What Stride has ready without a signal: the next game, this month and the next, then every game of the next two weeks. */
export const playerPlan =
  (
    guild: string,
    scope: EnabledModules,
    now: number,
    zone = DEFAULT_TIMEZONE,
  ): Plan =>
  async (get) => {
    const home = moduleOn(scope, "team")
      ? await get(homeQuery(guild), { next: true })
      : undefined;
    const next = home?.hero?.game.id;
    if (next) await get(gameQuery(guild, next), { next: true });
    await Promise.all([get(serversQuery()), get(serversQuery(true))]);
    const types = scheduleTypes(scope);
    if (!types) return;
    const today = calendarDay(now, zone);
    const following = Temporal.PlainDate.from(today)
      .with({ day: 1 })
      .add({ months: 1 })
      .toString();
    const months = await Promise.all(
      [{}, { day: following }].map((search) => {
        const { from, to } = calendarRange(search, today);
        return get(scheduleQuery(guild, { from, to, types }));
      }),
    );
    const games = new Set(
      months
        .flatMap((month) => month?.items ?? [])
        .flatMap((item) =>
          item.type === "game" &&
          item.game.endsAt > now &&
          item.startsAt < now + GAMES_AHEAD
            ? [item.game.id]
            : [],
        ),
    );
    if (next) games.delete(next);
    await Promise.all([...games].map((id) => get(gameQuery(guild, id))));
  };
