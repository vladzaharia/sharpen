import { type ClipTimes, share } from "../../../../src/team/coaching/control";
import { sampleTime } from "../../../../src/team/coaching/time";

export type ControlFigure = { label: string; value: string };

/** Puck control on one date: one player's, or the two teams'. */
export function controlOf(
  times: ClipTimes[] | undefined,
  game: string | undefined,
  player?: string,
): ControlFigure[] {
  const stats = times?.find((t) => t.id === game);
  const personal = stats?.players.find((p) => p.id === player);
  if (!stats || (player && !personal)) return [];
  const c = personal?.clock ?? stats.clock;
  const side = stats.side ?? "home";
  const ratio = stats.practice ? undefined : share(c, side);
  const team = stats.side ? "Team" : "Home";
  return [
    ...(personal
      ? [
          { label: "Visible", value: sampleTime(c.elapsed) },
          ...(personal.control
            ? [{ label: "On puck", value: sampleTime(personal.control) }]
            : []),
        ]
      : [
          { label: team, value: sampleTime(c[side]) },
          {
            label: stats.side ? "Opponent" : "Away",
            value: sampleTime(c[side === "home" ? "away" : "home"]),
          },
        ]),
    ...(ratio
      ? [{ label: `${team} share`, value: `${Math.round(ratio.percent)}%` }]
      : []),
  ];
}
