import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import { StageContext } from "../../../shell/stage";
import type { HubData, Visit } from "../data";
import { DatePage } from "../date";
import type { HomeProps } from "../hub";
import { News } from "../hub/news";
import { PlayersPage } from "../players";
import { resultsQuery } from "../results";
import { Reviews } from "../reviews";

vi.mock("../hub/about", () => ({ About: () => null }));
vi.mock("../../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));
vi.hoisted(() => vi.stubGlobal("matchMedia", () => ({ matches: false })));

const now = 1_800_000_000;
const self = { id: "one", name: "Hollander", number: "24" };
const wu = { id: "two", name: "Wu", number: "22" };
const dates = ["2027-01-10", "2027-01-03"];

/** Two scrimmages with #18 on the ice twice in each, and no graded play. */
const read = (jersey: Partial<Scrimmage>, person = self) =>
  ({
    hone: true,
    plus: true,
    name: "Ice Owls",
    team: "t",
    guildId: "g",
    now,
    practice: {
      self,
      roster: [self, wu],
      drills: [],
      focus: [],
      log: [],
    },
    evidence: { personal: [], team: [], players: [], scouts: [], matchups: [] },
    scrimmages: {
      sessions: dates.map((date, i) => ({
        date,
        startsAt: now - (i * 7 + 5) * 86_400,
        endsAt: now - (i * 7 + 5) * 86_400 + 720,
        rink: "Rink",
        opponent: "Visitors",
        offensive: 0,
        goals: [],
        skaters: [
          {
            number: 18,
            role: "skater",
            seconds: 80,
            shifts: 2,
            longest: 50,
            goalsFor: 0,
            goalsAgainst: 0,
            partners: [],
            shiftStarts: [5, 400],
            shiftSeconds: [30, 50],
          },
        ],
        ...jersey,
      })),
    },
    reviews: dates.map((date, i) => ({
      kind: "scrimmage",
      role: "skater",
      gameId: `scrimmage-${date}`,
      title: "Scrimmage",
      startsAt: now - (i * 7 + 5) * 86_400,
      personId: person.id,
      name: person.name,
      number: 18,
      seconds: 80,
      shifts: 2,
      longest: 50,
      goalsFor: 0,
      goalsAgainst: 0,
      shiftStarts: [5, 400],
      shiftSeconds: [30, 50],
      official: null,
      plan: [],
    })),
  }) as unknown as HubData;
const mine = read({ myNumber: 18, myColor: 9 });
const theirs = read(
  {
    links: [
      { number: 18, personId: wu.id, sweater: { colors: [9], color: 9 } },
    ],
  } as unknown as Partial<Scrimmage>,
  wu,
);

const draw = (page: ReactNode, staff = false) => {
  const client = new QueryClient();
  client.setQueryData(resultsQuery("g", "t", staff).queryKey, {
    games: [],
  } as never);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <StageContext value={{ stage: null } as never}>{page}</StageContext>
    </QueryClientProvider>,
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
};
const props = (data: HubData, visit: Visit, staff = false) => ({
  data,
  staff,
  visit,
  busy: false,
  offline: false,
  both: false,
  clip: vi.fn(),
  send: vi.fn(),
  write: vi.fn(),
  change: vi.fn(),
  go: vi.fn(),
  onBack: vi.fn(),
});

it("opens Reviews on the reader's shifts over every scrimmage", () => {
  const page = draw(<Reviews {...props(mine, { page: "reviews" })} />);
  expect(page).toContain("4 shifts");
  expect(page).toContain("2 scrimmages, 2:40 on the ice");
  expect(page).toContain("Watch my shifts");
  expect(page).not.toContain("No clips yet");
  // The word belongs to a habit.
  expect(page).not.toContain("Every time");
  expect(page).toMatch(/Clips Shift 1/);
});

it("counts the team's film on its side, in Stride and in Rally", () => {
  const filters = { subject: "team" };
  const team = (data: HubData, staff = false) =>
    draw(
      <Reviews {...props(data, { page: "reviews", filters }, staff)} />,
      staff,
    );
  const page = team(mine);
  expect(page).toContain("2 scrimmages Watch replay");
  expect(page).not.toContain("Add film");
  expect(page).not.toContain("No clips yet");
  expect(team(theirs, true)).toContain("2 scrimmages Watch replay Add film");
  const none = { ...mine, scrimmages: undefined, reviews: [] } as HubData;
  expect(team(none)).toContain("No clips yet");
  expect(team(none)).not.toContain("Watch replay");
});

it("says that there is nothing where no jersey is the reader's", () => {
  const nobody = { ...read({}), reviews: [] } as HubData;
  const page = draw(<Reviews {...props(nobody, { page: "reviews" })} />);
  expect(page).toContain("No film of you yet");
  expect(page).not.toContain("Watch my shifts");
});

it("holds the shifts of a date under Clips", () => {
  const visit: Visit = { page: "date", game: `scrimmage-${dates[0]}` };
  const page = draw(<DatePage {...props(mine, visit)} />);
  expect(page).toMatch(/Clips.*Shift 1 0:05.*Shift 2 6:40/);
  expect(page).not.toContain("No clips yet");
});

it("counts the clips of a team's date without a graded play", () => {
  const observations = [
    { at: 30, kind: "wide", read: "a" },
    { at: 90, kind: "wall", read: "b" },
  ];
  const page = draw(
    <DatePage
      {...props(read({ myNumber: 18, observations } as never), {
        page: "date",
        game: `scrimmage-${dates[0]}`,
        filters: { subject: "team" },
      })}
    />,
  );
  expect(page).toContain("2 clips");
  expect(page).not.toContain("No clips yet");
});

it("puts a newer league game above the scrimmage under New", () => {
  const last = {
    id: "g9",
    title: "Hogs",
    kind: "game",
    startsAt: now - 86_400,
    score: [3, 2],
  };
  const page = draw(
    <News
      {...({ data: { ...mine, last }, go: () => {} } as unknown as HomeProps)}
    />,
  );
  expect(page).toMatch(/Hogs.*scrimmage 2 shifts/);
});

it("shows the newest own scrimmage under New", () => {
  const page = draw(
    <News {...({ data: mine, go: () => {} } as unknown as HomeProps)} />,
  );
  expect(page).toMatch(/Jan 10, 2027, scrimmage 2 shifts, 1:20/);
  expect(page).not.toContain("No film yet");
});

it("counts the shifts of a player in Rally's list and on their page", () => {
  const list = draw(
    <PlayersPage {...props(theirs, { page: "players" }, true)} />,
    true,
  );
  expect(list).toMatch(/Wu 4 shifts/);
  const [review] = theirs.reviews ?? [];
  const reviews = [...(theirs.reviews ?? []), { ...review, gameId: "g1" }];
  const both = { ...theirs, reviews } as HubData;
  expect(
    draw(<PlayersPage {...props(both, { page: "players" }, true)} />, true),
  ).toMatch(/Wu 1 game/);
  const one = draw(
    <PlayersPage
      {...props(theirs, { page: "players", player: "two" }, true)}
    />,
    true,
  );
  expect(one).toContain("2 scrimmages, 2:40 on the ice");
  expect(one).toContain("Watch shifts");
  expect(one).not.toContain("No clips yet");
});
