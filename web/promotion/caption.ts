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
        ? `When do I leave? Once you’re in for ${game}, open Trip in the Stride app. Set Travel times, then tap Follow trip to see when to pack and leave.`
        : `Dark or light? Open ${game} in Stride to check your jersey and locker room.`,
    gameday:
      kind === "story"
        ? `Who’s in? Captains and alternates, open ${game} in the Rally app and tap Follow team. Check replies and goalie coverage. At the rink, mark arrivals in Roll call.`
        : `Need a goalie? Captains and alternates, open ${game} in Rally. Tap Find goalie on the Goalie out alert. Check the names and tap Start asking. Requests close 30 minutes before puck drop.`,
    sharpen:
      kind === "story"
        ? `Playing and captaining? Stride for your trip. Rally for your team.\n\nOpen ${game} in both apps. Tap Follow trip in Stride to see when to leave and Follow team in Rally to check replies and arrivals.`
        : `When’s puck drop? Check the time, rink and jersey for ${game} in Stride. Captains and alternates can check replies and goalie coverage in Rally.`,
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
