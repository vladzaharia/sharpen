import { APP_NAMES } from "../../src/core/app-names";
import { apps, type Channels, type Link, type Selection } from "./links";
import { installAdvice, promotionTeam } from "./messages";

function destination(name: string, { platform, label, url }: Link) {
  if (!platform) return `Read the ${name} guide\n${url}`;
  const channel = label.startsWith(platform) ? label : `${platform} · ${label}`;
  return `${name} · ${channel}\n${url}`;
}

/** A phone viewing a post needs the same destinations as the printed codes. */
export function caption(
  kind: "story" | "square",
  app: Selection,
  team: string,
  channels: Channels,
): string {
  const club = promotionTeam(team);
  const game = club ? `the next ${club} game` : "the next game";
  const copy = {
    player:
      kind === "story"
        ? `When do I leave? Open ${game} in the Stride app. Set your travel times in Trip to see when to head out.`
        : `Dark or light? In Stride, check your jersey and locker room for ${game}.`,
    gameday:
      kind === "story"
        ? `Who’s in? Check replies for ${game} in Rally, then take roll call at the rink.`
        : `Need a goalie? Captains and alternates can use Rally to ask subs for ${game} until 30 minutes before puck drop.`,
    sharpen: [
      club ? `Game day for ${club}` : "Game day",
      "Players, check your jersey and locker room in Stride.",
      "Captains and alternates, check replies and find a sub in Rally.",
    ].join("\n"),
  };
  const selected = app === "sharpen" ? apps : [app];
  const links = selected.flatMap((product) => channels[product]);
  return [
    copy[app],
    installAdvice(
      links.map((link) => link.label),
      true,
    ),
    ...selected.flatMap((product) =>
      channels[product].map((link) => destination(APP_NAMES[product], link)),
    ),
  ]
    .filter(Boolean)
    .join("\n\n");
}
