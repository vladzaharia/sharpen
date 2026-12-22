import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import { useState } from "react";
import { Button, type CrestTeam } from "../../packages/ui/src";
import type { Volume } from "../../packages/ui/src/tokens";
import type { AppId } from "../../src/core/app-names";
import type { GroupId } from "../../src/shell/app";
import { type Entry, entriesFor } from "../../src/shell/directory";
import type { Level } from "../../src/shell/level";
import { placeOf } from "../../src/shell/places";
import { Everything, useEverything } from "../shell/everything";
import everything from "../shell/everything.css?url";
import find from "../shell/find.css?url";
import { type Frame, FrameContext } from "../shell/frame";
import { browserHistory } from "../shell/history";
import { connectLayers } from "../shell/layers";
import { SignTeams } from "../shell/sign";
import { Styles } from "../shell/styles";
import type { States } from "./main";

type Row = [
  sign: Entry["sign"],
  name: string,
  fact?: string,
  words?: string,
  tone?: "bad" | "warn" | "good",
];
const idOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/['’+]/g, "")
    .replace(/[^a-z0-9]+/g, "-");
const list = (groups: Partial<Record<GroupId, Row[]>>): Entry[] =>
  Object.entries(groups).flatMap(([group, rows]) =>
    rows.map(([sign, name, fact, words, tone]) => ({
      id: `${group} ${idOf(name)}`,
      group: group as GroupId,
      sign,
      name,
      to: `/${idOf(name)}`,
      words,
      ...(fact && { fact: { text: fact, tone } }),
      ...(name === "Duties" && { sheet: "duties" }),
    })),
  );

const settings: Row[] = [
  ["icon:bell", "Messages and reminders", "", "alerts notifications discord"],
  ["icon:smartphone", "This phone", "", "calendar sync widgets watch"],
  ["icon:key-round", "Sign-in and account", "", "delete sign out"],
  ["icon:circle-help", "Guides and tours", "", "help terms privacy"],
];
const samples: Partial<
  Record<AppId, { entries: Entry[]; answers: Entry[]; main: string }>
> = {
  player: {
    main: "Calendar",
    entries: list({
      games: [
        ["crest:northshore", "Northshore", "Tonight 9:30", "lineup late note"],
        ["crest:barn-owls", "Barn Owls, sub", "Sun 20", "ask defense"],
        ["crest:fog-hawks", "Fog Hawks", "Reply by Tue", "wed 23", "warn"],
        ["icon:calendar-days", "Calendar", "4 this week", "agenda month"],
        ["icon:trending-up", "My season", "14 points", "goals stats card"],
        ["icon:trophy", "Results", "Won 4–2", "scores standings"],
        ["icon:chart-column", "Leaders", "Kim, 14 goals", "stats goals"],
        ["icon:megaphone", "Announcements", "3 new", "message captain"],
        ["icon:calendar-x", "Skip games", "None", "away vacation"],
        ["icon:book-open", "Rulebook", "", "rules penalties"],
      ],
      team: [
        ["crest:ice-owls", "Ice Owls", "13 players", "teammates roster"],
        ["plate:8", "My profile", "Left wing", "number positions phone"],
        ["icon:beer", "Duties", "Beer tonight", "water pucks snacks laundry"],
        ["icon:ban", "Blocked people", "None", "report block unblock"],
      ],
      ice: [
        [
          "icon:ice-skate",
          "My skates",
          "Due in 2 skates",
          "sharpening hollow",
          "warn",
        ],
        ["icon:calendar-clock", "Reserve a slot", "Sat 11:40 AM", "sharpening"],
        ["icon:car", "Tonight's trip", "Leave 8:30 PM", "travel times drive"],
        ["icon:package", "Pack my bag", "9 to pack", "gear list"],
        ["icon:map", "Iceplex", "Rink 2, Room 3", "rink guide locker room"],
        ["icon:compass", "Find ice", "1 goalie spot", "drop in stick and puck"],
      ],
      training: [
        ["icon:route", "Drills", "Staggered entry", "practice skill"],
        ["glyph:goalie-mask", "Goalie drills", "3 ready", "crease angle post"],
        ["icon:layers", "Drill library", "", "all basics skills saved"],
        ["icon:clipboard-list", "Plan and log", "19 of 25 min", "minutes"],
      ],
      settings,
    }),
    answers: list({
      ice: [
        ["icon:arrow-up-down", "Change my hollow", "5/8″", "sharpening depth"],
        ["icon:inbox", "Request a hollow", "", "sharpening not on offer"],
      ],
      team: [
        ["plate:19", "Kim", "Center", "player person"],
        ["plate:7", "Sam", "Left wing", "player person"],
        ["plate:31", "Dee", "Goalie", "player person"],
      ],
    }),
  },
  sharpening: {
    main: "Find player",
    entries: list({
      sharpening: [
        ["icon:calendar-clock", "Tonight's session", "2 to go", "bench queue"],
        ["icon:search", "Find player", "", "code scan image"],
        ["icon:user-plus", "Walk-in", "", "add pair"],
        ["icon:inbox", "Hollow requests", "3", "approve decline", "warn"],
        ["icon:circle-dot", "Rings", "1/2″, 115 cycles", "stock replace life"],
        ["icon:qr-code", "Labels", "", "print batch revoke"],
        ["icon:calendar-days", "Sessions", "3 this week", "schedule repeat"],
        ["icon:history", "Past sessions", "", "complete correct"],
        ["icon:chart-column", "Reports", "", "export"],
        ["icon:map", "Iceplex", "", "rink guide"],
      ],
      settings: settings.slice(1),
    }),
    answers: list({
      team: [
        ["plate:19", "Kim", "1/2″, 8:45", "player person"],
        ["plate:4", "Nik", "5/8″, 8:50", "player person"],
      ],
    }),
  },
  dashboard: {
    main: "Players",
    entries: list({
      games: [
        ["icon:calendar-check", "This week", "4 to fix", "overview", "warn"],
        ["icon:swords", "Games", "12 ahead", "schedule add result cancel"],
        ["icon:shuffle", "League changes", "1 to decide", "review", "warn"],
        ["icon:refresh-cw", "League sync", "1 failed", "update", "bad"],
        ["icon:history", "Sync history", "", "attempts failed"],
        ["icon:trophy", "Seasons", "Winter", "start rename playoffs"],
        ["icon:upload", "Add from a file", "", "import schedule roster"],
        ["icon:book-open", "Rules", "", "read version publish"],
      ],
      team: [
        ["icon:users", "Players", "4 to review", "roster number", "warn"],
        ["icon:user-round", "People", "31", "roles access"],
        ["icon:shield", "Teams", "2", "add archive"],
        ["crest:ice-owls", "Ice Owls", "13"],
        ["crest:barn-owls", "Barn Owls", "14"],
      ],
      sharpening: [
        ["icon:calendar-clock", "Sessions", "3 this week", "schedule repeat"],
        ["icon:circle-dot", "Hollows", "5 on offer", "rings"],
        ["icon:inbox", "Requests", "3", "approve", "warn"],
        ["icon:qr-code", "Labels", "", "print batch"],
      ],
      ice: [["icon:map-pin", "Area and rinks", "Iceplex", "find ice"]],
      training: [["icon:layers", "Drill library", "", "practice"]],
      settings: [
        ["icon:message-square", "Messages", "7 days before", "reminders"],
        ["icon:hash", "Channels", "3 set", "discord posts"],
        ["icon:globe", "Time zone", "Pacific", "clock"],
        ["icon:circle-help", "Guides, terms, privacy", "", "help"],
      ],
    }),
    answers: list({
      team: [
        ["plate:22", "Jo", "Ice Owls", "player person"],
        ["plate:14", "Pat", "Ice Owls", "player person"],
      ],
    }),
  },
};

const logo = (field: string, line: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path d="M4 8 12 3h16l8 5v14q0 9-16 16Q4 31 4 22Z" fill="${field}" stroke="${line}" stroke-width="3"/><path d="m11 26 9-14 9 14" fill="none" stroke="${line}" stroke-width="4"/></svg>`,
  )}`;
const teams = new Map<string, CrestTeam>([
  ["northshore", { name: "Northshore", logoUrl: logo("#0b6b4f", "#f2c14e") }],
  ["barn-owls", { name: "Barn Owls", logoUrl: logo("#a63a28", "#f6e3c5") }],
  ["fog-hawks", { name: "Fog Hawks", colour: "#14607a" }],
  ["ice-owls", { name: "Ice Owls", logoUrl: logo("#0d2a4a", "#8fd0f5") }],
]);

const query = new URLSearchParams(location.search);
const volume = (query.get("volume") ?? "loud") as Volume;
const app = (query.get("app") ??
  { loud: "player", working: "sharpening", calm: "dashboard" }[
    volume
  ]) as AppId;
const level = (query.get("level") ?? "basic") as Level;
const sample = samples[app] ?? samples.player;
/** `&many=200`: as long as a list may become. */
const many = Array.from({ length: Number(query.get("many")) }, (_, index) => ({
  id: `many ${index}`,
  group: "team" as const,
  sign: `plate:${index % 100}` as const,
  name: `Player ${index + 1}`,
  to: `/player-${index + 1}`,
  fact: { text: "Skater" },
}));

function Screen() {
  const place = useLocation({ select: ({ pathname }) => pathname });
  const { open, show } = useEverything();
  const [presses, setPresses] = useState(0);
  if (!sample) return null;
  const entries = entriesFor([...sample.entries, ...many], level);
  const main = entries.find(({ name }) => name === sample.main) ?? entries[0];
  if (!main) return null;
  const frame: Frame = {
    app,
    level,
    volume,
    entries,
    answers: sample.answers,
    bar: { next: "/", main },
    here: placeOf(place, entries),
    pane: null,
    quiet: null,
    openEverything: show,
  };
  return (
    <FrameContext value={frame}>
      <SignTeams value={teams}>
        <Styles href={everything} />
        <Styles href={find} />
        <div
          style={{
            display: "grid",
            gridTemplateColumns:
              "repeat(auto-fit, minmax(min(100%, 18rem), 1fr))",
            blockSize: "48rem",
          }}
        >
          <Everything />
          <div inert={open} style={{ padding: "var(--pad)" }}>
            <p>{frame.here?.name ?? "Next"}</p>
            <Button onClick={show}>Everything</Button>{" "}
            <Button onClick={() => setPresses(presses + 1)}>
              Press {presses}
            </Button>
          </div>
        </div>
      </SignTeams>
    </FrameContext>
  );
}

const root = createRootRoute();
const history = browserHistory();
const router = createRouter({
  history,
  basepath: "/web/parts/index.html",
  routeTree: root.addChildren([
    createRoute({ getParentRoute: () => root, path: "/", component: Screen }),
    createRoute({ getParentRoute: () => root, path: "$", component: Screen }),
  ]),
});
connectLayers(history, router);

export const states: States = {
  Places: () => <RouterProvider router={router as never} />,
};
