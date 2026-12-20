import type { PlayerCtx } from "../player/games";
import { ownTraining } from "../team/coaching/practice";
import { equipmentLabel } from "../training/away/session";
import { targetText } from "../training/away/workout";
import { goalieSessionPace, summaries } from "../training/summary";
import {
  type Agenda,
  type DeviceApp,
  deviceKey,
  shortText,
  type Training,
} from "./model";

function priority(item: Training) {
  if (item.away) return 0;
  if (item.ice) return 1;
  if (item.favorite) return 2;
  return 3;
}

/** The agenda's teams are already ordered by name and scoped to this app.
 * Keep library access even without a game, saved plan or Hone grant. */
export function deviceTraining(
  ctx: Pick<PlayerCtx, "sql" | "actorId" | "personId" | "rank" | "teamOn">,
  guild: string,
  app: DeviceApp,
  teams: Agenda["teams"],
) {
  const items: Training[] = [];
  if (!ctx.teamOn || !ctx.personId) return items;
  for (const { id, name } of teams) {
    const team = shortText(name, 64);
    if (!team || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) continue;
    const data = ownTraining(
      ctx.sql,
      {
        teamId: id,
        userId: ctx.actorId,
        personId: ctx.personId,
        staff: app === "gameday",
      },
      ctx.rank(id),
    );
    if (!data) continue;
    const { tier, ice, favorite, active } = data;
    const item: Training = { teamId: deviceKey(guild, id), id, team, tier };
    if (ice && ice.drills.length <= 24) {
      const drills = ice.drills.map((i) => summaries[i]);
      const pace = ice.goalie && goalieSessionPace(ice.drills);
      if (drills.every((d) => d !== undefined)) {
        item.ice = {
          minutes: ice.minutes,
          people: ice.people,
          goalie: ice.goalie,
          drills: drills.map((d) => shortText(d.title, 80)),
          durations: drills.map((d) => d.minutes),
          ...(pace && { pace }),
        };
      }
    }
    if (favorite !== undefined && favorite <= 999) {
      const drill = summaries[favorite];
      if (drill)
        item.favorite = {
          drill: favorite,
          title: shortText(drill.title, 80),
          minutes: drill.minutes,
        };
    }
    if (active && active.plan.sets.length <= 256) {
      const { x, line, set, n, current, plan, nextMove } = active;
      item.away = {
        title: shortText(plan.title, 80),
        move: shortText(x.title, 80),
        reps: shortText(targetText(x, set.value), 80),
        set: n,
        sets: line.sets.length,
        done: current.done,
        total: plan.sets.length,
        equipment: shortText(equipmentLabel(x.equipment), 80),
        ...(nextMove && { next: shortText(nextMove.title, 80) }),
      };
    }
    items.push(item);
  }
  return items.sort((a, b) => priority(a) - priority(b)).slice(0, 12);
}
