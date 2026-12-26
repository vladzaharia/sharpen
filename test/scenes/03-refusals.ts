import { refuse } from "../../src/discord/refusals";
import type { MessageRows } from "../../src/protocol";
import type { Scene } from "./scene";

const scene = (title: string, answer: ReturnType<typeof refuse>): Scene => ({
  page: "06",
  title,
  message: answer,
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
          label: "Open the dashboard",
          url: "https://dashboard.sharpen.here/settings",
        },
      ],
    },
  ],
};

const scenes: Scene[] = [
  scene(
    "A time nobody can read",
    refuse(
      "unread",
      { typed: "half nine", kind: "time", like: "8:15 PM" },
      { reopen: "tm:v:-:form:00000000-0000-4000-8000-000000000000" },
    ),
  ),
  scene(
    "A time that does not exist",
    refuse(
      "skipped_hour",
      { time: "2:30 AM", day: "Mar 14" },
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
  scene(
    "A manager presses an old settings button",
    refuse("settings", {}, dashboard),
  ),
  scene(
    "Putting an alert away",
    refuse(
      "put_away",
      { by: "Dolo", time: "7:02 PM" },
      { open: "tm:game:northshore:manage" },
    ),
  ),
  scene("Two Captains, one request", refuse("beaten", {}, game)),
  scene("Settled already", refuse("settled", {}, game)),
  scene("Nothing was saved", refuse("broke", {}, game)),
  scene("Pressed outside the server", refuse("server_press", {}, game)),
  scene("Something broke", refuse("broke_after", {}, game)),
];
export default scenes;
