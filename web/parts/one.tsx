import { QueryClientProvider } from "@tanstack/react-query";
import { Layers, MapPin, Shuffle, Zap } from "lucide-react";
import { type CSSProperties, type ReactNode, useState } from "react";
import { Button, Crest, IconButton, Notice } from "../../packages/ui/src";
import { Slab } from "../../packages/ui/src/slab";
import type { Recap } from "../../src/team/coaching/view";
import { previewDrill } from "../../src/training/practice";
import { DrillStill, FilmStill } from "../apps/hone/film";
import mark from "../apps/hone/mark.css?url";
import { Choice, type ChoiceRow, EVERY_DATE } from "../apps/hone/one/choice";
import { type Dated, Dates, dateChoice } from "../apps/hone/one/dates";
import { Head } from "../apps/hone/one/head";
import { Marks, Rail, Route } from "../apps/hone/one/marks";
import { Numbers } from "../apps/hone/one/numbers";
import { Row, Rows, Verdict } from "../apps/hone/one/row";
import { Start } from "../apps/hone/one/start";
import { queryClient } from "../query-client";
import { PaneContext } from "../shell/frame";
import { Styles } from "../shell/styles";
import type { States } from "./main";

const at = (day: string) => Date.parse(`${day}T19:15:00-08:00`) / 1000;
const still = (
  <QueryClientProvider client={queryClient}>
    <FilmStill film={{ id: "sample" }} at={0} follows sign={<Zap />} />
  </QueryClientProvider>
);
const team = (name: string, colour: string) => ({ name, colour });
const dates: Dated[] = [
  {
    id: "g4",
    title: "Hollander Hockey Club of Snoqualmie",
    at: at("2026-12-17"),
    crest: team("Hollander", "#0b7a4b"),
    end: "Lost 2–3 OT",
    note: "Not reviewed",
  },
  {
    id: "s1",
    title: "Scrimmage",
    session: "scrimmage",
    at: at("2026-12-13"),
    still,
    end: "Dark 4, Light 2",
    note: "Two sides",
  },
  {
    id: "g3",
    title: "Northshore",
    at: at("2026-12-09"),
    crest: team("Northshore", "#1c50a8"),
    end: "Won 5–3",
  },
  {
    id: "g2",
    title: "Falcons",
    at: at("2026-10-31"),
    crest: team("Falcons", "#b3202e"),
    end: "Lost 2–3 OT",
  },
];
const film = {
  number: 24,
  role: "skater",
  url: "",
  seconds: 720,
  shifts: 15,
  longest: 62,
  goalsFor: 4,
  goalsAgainst: 1,
  offensive: 54,
  neutral: 22,
  defensive: 24,
  partners: [],
} satisfies Partial<Recap>;
const line = {
  goalie: false,
  goals: 2,
  assists: 1,
  points: 3,
  pim: 0,
  saves: 0,
  goalsAgainst: 0,
};
const habits: ChoiceRow[] = [
  { id: "entries", name: "On-time entries", end: <Marks hits={5} seen={8} /> },
  { id: "shifts", name: "Short shifts", end: <Marks hits={9} seen={15} /> },
  { id: "exits", name: "Clean exits", end: <Marks hits={3} seen={4} /> },
];
const stops = [
  "Change before you are tired",
  "Glide to the bench",
  "Short shift, hard backcheck",
  "First three strides",
  "Watch it again",
].map((name, n) => ({ id: String(n), name }));
const views = [
  { value: "was", label: "What happened" },
  { value: "do", label: "What to do" },
];

/** As wide as a page: the field runs over the margins of this one. */
const Page = ({ children }: { children: ReactNode }) => (
  <div style={{ marginInline: "calc(-1 * var(--pad))" }}>
    <Styles href={mark} />
    <PaneContext value={{ pane: null, quiet: null }}>{children}</PaneContext>
  </div>
);

function DateHead({ tone }: { tone: "happened" | "todo" }) {
  const [day, setDay] = useState<string | null>("g3");
  const [view, setView] = useState(tone === "todo" ? "do" : "was");
  return (
    <Page>
      <Head
        id="one"
        title="Reviews"
        tone={tone}
        end={
          <Choice
            label="Dates"
            value={day}
            all={EVERY_DATE}
            rows={dates.map(dateChoice)}
            onChange={setDay}
          />
        }
      >
        <Slab
          buttons
          label="Show"
          options={views}
          value={view}
          onChange={setView}
        />
        <Rail steps={stops} at={0} name="Shifts and backchecks" />
        <Start
          drill={{ minutes: 8 }}
          onStart={() => {}}
          done={tone === "todo" ? { press() {} } : undefined}
        >
          {tone === "todo" && <Button wide>Quick feet in place</Button>}
        </Start>
      </Head>
    </Page>
  );
}

function HabitHead() {
  const [habit, setHabit] = useState<string | null>("entries");
  return (
    <Page>
      <Head
        id="habit"
        title="Habits"
        tone="happened"
        end="All dates"
        bar={
          <Slab
            views
            label="Reviews"
            options={[
              { value: "dates", label: "Dates" },
              { value: "habits", label: "Habits" },
            ]}
            value="habits"
            onChange={() => {}}
          />
        }
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
          }}
        >
          <Choice
            label="Habits"
            value={habit}
            rows={habits}
            onChange={setHabit}
          />
          <Marks hits={5} seen={8} bare />
        </div>
      </Head>
    </Page>
  );
}

export const states: States = {
  "A date, what happened": () => <DateHead tone="happened" />,
  "A date, what to do": () => <DateHead tone="todo" />,
  "A habit": HabitHead,
  "An opponent": () => (
    <Page>
      <Head
        id="prep"
        title="Hollander"
        tone="opponent"
        color="#0b7a4b"
        back={{ label: "Next opponents", press() {} }}
        end="2 games on film"
        under={
          <>
            <Crest team={team("Hollander", "#0b7a4b")} size={34} decorative />
            Thu Dec 17, 7:15 PM
          </>
        }
      >
        <Start
          drill={{ minutes: 12 }}
          label="Practice from film"
          onStart={() => {}}
        />
      </Head>
    </Page>
  ),
  /* Beside a side: the field ends before the slanted edge. */
  "Beside a side": () => (
    <div
      style={
        {
          "--band-top": "10px",
          "--pad-r": "86px",
          inlineSize: "min(693px, 100%)",
        } as CSSProperties
      }
    >
      <DateHead tone="happened" />
    </div>
  ),
  "Training, one date only, no signal": () => (
    <Page>
      <Head
        id="ice"
        title="OnIce Training"
        tone="training"
        sign={<Layers aria-hidden />}
        end={
          <Choice
            label="Dates"
            value="g3"
            rows={dates.slice(2, 3).map(dateChoice)}
            onChange={() => {}}
          />
        }
      >
        <Start drill={{ minutes: 6 }} disabled onStart={() => {}} />
      </Head>
    </Page>
  ),
  "On its way": () => (
    <Page>
      <Head id="wait" title="Reviews" tone="happened" waiting />
      <div style={{ padding: "var(--pad)" }}>
        <Numbers waiting />
      </div>
    </Page>
  ),
  Numbers: () => <Numbers film={film} line={line} distance={212} />,
  "Numbers of a goalie": () => (
    <Numbers
      film={{ ...film, role: "goalie" }}
      line={{ ...line, goalie: true, saves: 31 }}
    />
  ),
  "A jersey in question": () => (
    <Numbers film={film} dispute={<Notice>Jersey reported</Notice>} />
  ),
  Clips: () => (
    <Rows label="Clips">
      <Row
        item="a"
        still={still}
        tab="1:32"
        name="Early"
        fact="On-time entries"
        end={<Verdict habit="onTime" clip={{ matched: false }} />}
        here
        onOpen={() => {}}
      />
      <Row
        item="b"
        still={still}
        tab="0:37"
        name="On time"
        fact="On-time entries"
        end={<Verdict habit="onTime" clip={{ matched: true }} />}
        onOpen={() => {}}
      />
    </Rows>
  ),
  Drills: () => (
    <Rows label="Drills" action>
      {[1, 4].map((id) => {
        const x = previewDrill(id);
        return (
          x && (
            <Row
              key={id}
              still={<DrillStill drill={x} cut />}
              name={x.title}
              fact={x.players}
              end={`${x.minutes} min`}
              action={
                <IconButton label={`Another drill than ${x.title}`}>
                  <Shuffle />
                </IconButton>
              }
              onOpen={() => {}}
            />
          )
        );
      })}
    </Rows>
  ),
  "Small rows": () => (
    <Rows label="More" small>
      <Row still={<MapPin />} name="Compare dates" onOpen={() => {}} />
      <Row
        still={<Zap />}
        name="Ice Owls review"
        end="Dec 9"
        onOpen={() => {}}
      />
    </Rows>
  ),
  "All dates": () => <Dates label="Dates" rows={dates} onOpen={() => {}} />,
  "No dates": () => <Dates label="Dates" rows={[]} onOpen={() => {}} />,
  "The whole path": () => (
    <Route
      label="Shifts and backchecks"
      steps={stops}
      at={1}
      onPick={() => {}}
    />
  ),
};
