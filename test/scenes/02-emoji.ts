import {
  type DmGame,
  movedUpMessage,
  nudgeMessage,
} from "../../src/team/dm-messages";
import type { Scene } from "./scene";

// The design's cast: Thursday, December 17, 2026 at 9:30 PM in Los Angeles.
const starts = Date.parse("2026-12-18T05:30:00Z") / 1000;
const game: DmGame = {
  id: "northshore",
  team_id: "ice-owls",
  starts_at: starts,
  ends_at: starts + 4500,
  time_zone: "America/Los_Angeles",
  status: "scheduled",
  kind: "game",
  opponent: "Northshore",
  rink: "Iceplex, Rink 2",
  locker_room: "",
  home: 1,
  jersey: "dark",
  team_name: "Ice Owls",
  logo_emoji_id: null,
  logo_emoji_name: null,
};
const guild = "100000000000000001";

const scenes: Scene[] = [
  {
    page: "01",
    title: "Two games without an answer",
    message: nudgeMessage(game, guild, null),
  },
  {
    page: "01",
    title: "A spot opens",
    message: movedUpMessage(game, guild, undefined),
  },
];

export default scenes;
