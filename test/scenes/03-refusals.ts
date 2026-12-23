import { refuse } from "../../src/discord/refusals";
import type { MessageRows } from "../../src/protocol";
import type { Scene } from "./scene";

const scene = (title: string, answer: ReturnType<typeof refuse>): Scene => ({
  page: "06",
  title,
  message: answer.data,
});
const game: { rows: MessageRows } = {
  rows: [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 2,
          label: "Open the game",
          custom_id: "tm:game:northshore:open",
        },
      ],
    },
  ],
};

const dashboard: { rows: MessageRows } = {
  rows: [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 5,
          label: "Open settings",
          url: "https://dashboard.sharpen.here/settings",
        },
      ],
    },
  ],
};

const scenes: Scene[] = [
  scene("In, on last week's game", refuse("played", {}, game)),
  scene(
    "Answers are closed",
    refuse("answers_closed", { time: "8:30 PM", answer: "Maybe" }, game),
  ),
  scene(
    "A time nobody can read",
    refuse(
      "unread",
      { typed: "half nine", kind: "time", like: "18:30" },
      { reopen: "tm:v:-:form:00000000-0000-4000-8000-000000000000" },
    ),
  ),
  scene(
    "A channel that is closed to Sharpen",
    refuse(
      "channel_closed",
      {},
      { channel: "https://discord.com/channels/100000000000000001" },
    ),
  ),
  scene("A third goalie", refuse("role_full", { day: "Thu, Dec 17" }, game)),
  scene(
    "A manager presses an old settings button",
    refuse("settings", {}, dashboard),
  ),
  scene(
    "Putting an alert away",
    refuse(
      "put_away",
      { by: "Nik", time: "7:02 PM" },
      { open: "tm:game:northshore:manage" },
    ),
  ),
  scene("Two Captains, one request", refuse("beaten", {}, game)),
  scene("Settled already", refuse("settled", {}, game)),
  scene(
    "More names than Discord takes",
    refuse(
      "names_limit",
      { most: 25, over: 6 },
      { askmore: "tm:game:northshore:manage" },
    ),
  ),
  scene("Nothing was saved", refuse("broke", {}, game)),
  scene("Pressed outside the server", refuse("server_press", {}, game)),
  scene("Something broke", refuse("broke_after", {}, game)),
];
export default scenes;
