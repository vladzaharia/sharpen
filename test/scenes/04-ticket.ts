/** The ticket through the week, drawn by the real builders from the design's own cast. */
import { row as controls, press } from "../../src/discord/parts";
import { refused } from "../../src/discord/refusals";
import type { Message } from "../../src/protocol";
import {
  deletedTwice,
  giveUp,
  moreView,
  waitlisted,
} from "../../src/team/ticket/answers";
import { type TicketGame, weekTicket } from "../../src/team/ticket/week";
import type { WhosIn, WhosInRow } from "../../src/team/whos-in";
import type { Scene } from "./scene";

const START = 1797571800;
const game: TicketGame = {
  id: "g",
  kind: "game",
  opponent: "Northshore",
  starts_at: START,
  time_zone: "America/Los_Angeles",
  rink: "Rink 2",
  jersey: "dark",
  previous_starts_at: null,
};
const practice: TicketGame = {
  ...game,
  kind: "practice",
  opponent: "",
  starts_at: 1798604100,
  rink: "Rink 1",
};
const row = (name: string): WhosInRow =>
  ({ personId: name, name, late: false, leavesEarly: false }) as WhosInRow;
const who = (
  groups: Partial<Record<WhosIn["groups"][number]["key"], string>>,
  gap = false,
): WhosIn =>
  ({
    header: {},
    gap,
    duties: [],
    groups: Object.entries(groups).map(([key, names]) => ({
      key,
      rows: names.split(" ").map(row),
    })),
  }) as unknown as WhosIn;
const full = {
  C: "Bo Rae Tay",
  W: "Kim Sam Lu Jo Theo",
  D: "Nik Moe Ola Pat",
  goalies: "Dee",
  out: "Robin",
  waitlist: "Bartholomew-James Wojciechowska",
};
const scene = (page: string, title: string, message: Message): Scene => ({
  page,
  title,
  message,
});
export default [
  scene(
    "01",
    "The card arrives",
    weekTicket({ game, state: "announced", who: who({}), roles: ["1"] }),
  ),
  scene(
    "01",
    "The very first one in a club",
    weekTicket({ game, state: "announced", who: who({}), first: true }),
  ),
  scene(
    "01",
    "Names fill the card",
    weekTicket({
      game,
      state: "announced",
      who: who({ W: "Kim Rae Bo", D: "Nik", goalies: "Dee", maybe: "Tay" }),
    }),
  ),
  scene(
    "01",
    "More, on the card",
    moreView(
      game,
      {
        status: "in",
        late: false,
        lateMinutes: null,
        leavesEarly: false,
        note: "Straight from work",
      },
      {
        duties: [["duty_beer", "Beer is on you"]],
        guide: "tm:game:g:rink-room",
        next: "tm:me:-:my-games",
      },
    ),
  ),
  scene(
    "01",
    "Somebody deletes the ticket twice",
    deletedTwice("Ice Owls", game, 11, "tm:dm:1:g:post-again"),
  ),
  scene(
    "01",
    "Thirteen in, two waiting",
    weekTicket({ game, state: "full", who: who(full) }),
  ),
  scene(
    "01",
    "In, when every spot is taken",
    waitlisted(game, 2, "tm:game:g:out"),
  ),
  scene(
    "01",
    "Out or Maybe, when others wait for the spot",
    giveUp(["Bartholomew-James", "Wojciechowska"], undefined, {
      leave: "tm:game:g:drop",
      stay: "tm:game:g:in",
    }),
  ),
  scene(
    "01",
    "A suspended player presses In",
    refused(
      "You are suspended for Thu 9:30 PM. Your answer was not saved",
      [controls([press("calendar", "tm:me:-:my-games")])],
      "Game 1 of 2",
    ) as unknown as Message,
  ),
  scene(
    "02",
    "The card in the channel",
    weekTicket({ game: practice, state: "announced", who: who({}) }),
  ),
  scene(
    "02",
    "Full",
    weekTicket({
      game: practice,
      state: "full",
      who: who({ ...full, out: "Sam", waitlist: "Remy" }),
    }),
  ),
] satisfies Scene[];
