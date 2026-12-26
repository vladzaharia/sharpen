import { UPLOAD_GOALIE_CLIP } from "../../copy";
import { clock, dayLabel } from "../../core/game-clock";
import { escapeMarkdown } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import type { GameRow } from "../games";
import { check, keyOf, row, type Training } from "./discord-controls";
import { cameraDates, playerCameraGame } from "./goalie-camera";
import { gameTitle } from "./view";

const pageSize = 25;
const dates = (c: Training) =>
  c.data.plus ? cameraDates(c.sql, c.actor, c.context.core.env) : [];
const key = (g: GameRow) =>
  keyOf([g.id, g.starts_at, g.ends_at, g.rink, gameTitle(g)]);
const title = "Games and practices";

export function cameraMenu(c: Training) {
  return dates(c).length ? [c.button("net-games", title)] : [];
}

// Resolve the current member's dated selection again before issuing a link.
export function cameraPage(c: Training, action: "net-games" | "net-game") {
  const { i } = c.context;
  const select = action === "net-game";
  check(
    i.type === 3 &&
      (select
        ? i.data?.values?.length === 1 && c.value && !c.arg
        : !i.data?.values),
  );
  const games = dates(c);
  const at = select ? c.value : c.arg;
  const index = at ? games.findIndex((g) => key(g) === at) : 0;
  const game = games[index];
  check(game, "Choose a current game or practice.");
  if (select) {
    check(c.staff || playerCameraGame(c.sql, c.actor, game.id));
    return c.page(
      escapeMarkdown(gameTitle(game)),
      [
        `${textEmoji("game")} ${c.when(game.starts_at)} to ${clock(game.ends_at, c.zone(game.starts_at), "context")}`,
        game.rink ? `${textEmoji("rink")} ${escapeMarkdown(game.rink)}` : "",
      ],
      [
        row(c.open(UPLOAD_GOALIE_CLIP, { camera: game.id }), c.game(game.id)),
        row(c.button("net-games", title, key(game)), c.home),
      ],
    );
  }
  const start = Math.floor(index / pageSize) * pageSize;
  const options = games.slice(start, start + pageSize).map((g) => ({
    value: key(g),
    label: gameTitle(g),
    description: [
      dayLabel(g.starts_at, Date.now() / 1000),
      `${clock(g.starts_at)} PT`,
      g.rink,
    ]
      .filter(Boolean)
      .join(" · "),
  }));
  const before = games[start - 1],
    after = games[start + pageSize];
  return c.page(
    title,
    [],
    [
      c.select("net-game", "Choose a game or practice", options),
      row(
        ...(before ? [c.button("net-games", "Newer games", key(before))] : []),
        ...(after ? [c.button("net-games", "Older games", key(after))] : []),
        c.home,
      ),
    ],
  );
}
