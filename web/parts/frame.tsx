import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useLocation,
  useRouter,
} from "@tanstack/react-router";
import {
  Building2,
  Map as MapIcon,
  Settings2,
  Share2,
  SquarePen,
  Users,
} from "lucide-react";
import { type ReactElement, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Action,
  Actions,
  type BlockProps,
  Button,
  ComponentProvider,
  Crest,
  Group,
  Iced,
  type IcedPlace,
  ListRow,
  Poster,
  RowList,
  TextField,
  toast,
} from "../../packages/ui/src";
import type { Volume } from "../../packages/ui/src/tokens";
import type { AppId } from "../../src/core/app-names";
import { entriesFor } from "../../src/shell/directory";

import type { Level } from "../../src/shell/level";
import { volumeOf } from "../../src/shell/volume";
import { HoneStyles } from "../apps/hone/styles";
import bar from "../shell/bar.css?url";
import everything from "../shell/everything.css?url";
import find from "../shell/find.css?url";
import { useFrame } from "../shell/frame";
import header from "../shell/header.css?url";
import { browserHistory } from "../shell/history";
import { connectLayers, onLayer, useLayer } from "../shell/layers";
import { pageMoves } from "../shell/moves";
import moves from "../shell/moves.css?url";
import { Next } from "../shell/next";
import next from "../shell/next.css?url";
import { DetailsPlace, Place } from "../shell/place";
import place from "../shell/place.css?url";
import { Shell, type ShellProps } from "../shell/shell";
import shell from "../shell/shell.css?url";
import { Task, Touches } from "../shell/side";
import signalStyle from "../shell/signal.css?url";
import { Styles } from "../shell/styles";
import type { States } from "./main";
import { DetailsHere, Main, type StackName, stacks } from "./pages";
import { samples, teams } from "./samples";

const query = new URLSearchParams(location.search);
const asked = <Value extends string>(name: string, other: Value) =>
  (query.get(name) as Value | null) ?? other;
const app = asked<AppId>("app", "player");
const volume = asked<Volume>("volume", volumeOf(app, "/"));
const level = asked<Level>("level", "plus");
/** `?touches=0`: nothing stands beside the page. */
const touches = query.get("touches") !== "0" && volume !== "calm";

const people: Record<AppId, { number: string; name: string }> = {
  player: { number: "18", name: "Moreau" },
  gameday: { number: "24", name: "Hollander" },
  sharpening: { number: "10", name: "Braden" },
  dashboard: { number: "41", name: "Nat" },
};
const shown: StackName = app === "gameday" ? "gameday" : "home";
const all = stacks[shown];
const kinds = Object.keys(all).slice(0, Number(query.get("jobs") ?? 4));

const sample = samples[app] ?? samples.player;
if (!sample) throw new Error("No places");
const entries = entriesFor(sample.entries, level).map((entry) => ({
  ...entry,
  // The front of the group is the place in the bar.
  ...(entry.name === "Drills" && { to: "/drills" }),
}));
const main = entries.find(({ name }) => name === sample.main) ?? entries[0];
if (!main) throw new Error("No place for the bar");
const training = entries.find(({ group }) => group === "training");
const places: ShellProps["bar"] = {
  next: "/",
  main,
  ...(app !== "sharpening" && app !== "dashboard" && { training }),
};
const jobOf = (kind: string, rank: number) => ({
  id: kind,
  kind,
  place: kind,
  rank,
  pinned: kind === "tonight",
});

const line: IcedPlace[] = [
  { position: "LW", number: "18", name: "Moreau", me: true },
  { position: "C", number: "00", name: "Germaine" },
  { position: "RW", number: "74", name: "Jonesy" },
  { position: "LD", number: "44", name: "Reed" },
  { position: "RD", number: "96", name: "Conway" },
  { position: "G", number: "33", name: "Goldberg" },
];

/** What the page touches: the ice of a line first, then rows. */
const Beside = () =>
  touches && (
    <Touches of="northshore" title="Line 2" fact="Tonight">
      <Iced name="Line 2" line={line} />
      <Group name="Announcements" fact="2 more">
        <p>Bring both jerseys, just in case.</p>
      </Group>
    </Touches>
  );

/** Something to write, which a turned tablet has to keep. */
function Note() {
  const { open, show, close } = useLayer("note");
  return (
    <>
      <Actions>
        <Action sign={<SquarePen />} onClick={show}>
          Add note
        </Action>
        <DetailsPlace />
      </Actions>
      {open && (
        <Task
          title="Add note"
          onClose={close}
          footer={
            <Button variant="primary" onClick={close}>
              Save
            </Button>
          }
        >
          <TextField label="Note" />
        </Task>
      )}
    </>
  );
}

let finish: (kind: string) => void = () => {};
let jobs: ReturnType<typeof jobOf>[] | undefined = kinds.map(jobOf);

function App() {
  const [left, setLeft] = useState(jobs ?? []);
  const [on, setOn] = useState(query.get("signal") !== "off");
  const [tries, setTries] = useState(0);
  const [waiting, setWaiting] = useState(Number(query.get("waiting")));
  // What a check of the frame makes happen from outside.
  useEffect(() => {
    const off = () => setOn(false);
    const back = () => setOn(true);
    addEventListener("offline", off);
    addEventListener("online", back);
    return () => {
      removeEventListener("offline", off);
      removeEventListener("online", back);
    };
  }, []);
  const router = useRouter();
  jobs = left;
  finish = (kind) => setLeft((now) => now.filter(({ id }) => id !== kind));
  const say = (name: string) => ({ onPress: () => toast(name, "neutral") });
  return (
    <>
      {[
        shell,
        header,
        bar,
        place,
        next,
        signalStyle,
        everything,
        find,
        moves,
      ].map((href) => (
        <Styles key={href} href={href} />
      ))}
      {level === "plus" && <HoneStyles open={false} />}
      <Shell
        app={app}
        level={query.has("early") ? undefined : level}
        entries={entries}
        answers={sample?.answers}
        bar={places}
        jobs={left}
        viewer={query.has("nobody") ? { name: "Moreau" } : people[app]}
        where={
          app === "player" || app === "gameday"
            ? {
                name: query.has("long")
                  ? "Northern Lakes Ice Owls Selects"
                  : "Ice Owls",
                detail: "Lakeside",
                sign: (
                  <Crest
                    decorative
                    size={28}
                    team={teams.get("ice-owls") ?? { name: "Ice Owls" }}
                  />
                ),
              }
            : app === "sharpening"
              ? {
                  name: "Before Northshore",
                  sign: <Settings2 />,
                  menu: say("Sessions"),
                }
              : { name: "Lakeside", sign: <Building2 /> }
        }
        teams={teams}
        switcher={query.has("stay") ? undefined : say("Apps")}
        notices={{
          count: 3,
          // Its notice links to a job.
          onPress: () =>
            void router.history.push(
              `/web/parts/frame.html${location.search}&open=reply`,
            ),
        }}
        account={say("My account")}
        tools={
          query.has("stay")
            ? [{ name: "Share link", sign: <Share2 />, ...say("Copied") }]
            : []
        }
        signal={{
          on,
          savedAt: Date.now() - 3_600_000,
          waiting,
          // The second try finds it.
          retry: async () => {
            await new Promise((done) => setTimeout(done, 300));
            setTries(tries + 1);
            if (!tries) return false;
            setWaiting(0);
            setOn(true);
            return true;
          },
        }}
      >
        <Outlet />
      </Shell>
    </>
  );
}

const render = Object.fromEntries(
  Object.entries(all).map(([kind, draw]) => [
    kind,
    () => draw(() => finish(kind)) as ReactElement<BlockProps>,
  ]),
);

function First() {
  const { history } = useRouter();
  if (volume === "calm") return <Office />;
  return (
    <DetailsHere value={touches && <DetailsPlace />}>
      <Next
        jobs={query.has("early") ? undefined : jobs}
        render={render}
        rest={
          <Main
            onClick={() =>
              history.push(`/web/parts/frame.html/calendar${location.search}`)
            }
          >
            Calendar
          </Main>
        }
      />
      <Beside />
    </DetailsHere>
  );
}

/** A name or a page that comes later: `parts:title` names the page, `?slow` waits for `parts:drawn`. */
function useLater(path: string) {
  const [title, setTitle] = useState<string>();
  // Every visit loads anew.
  const slow = !query.has("slow");
  const [at, setAt] = useState({ path, drawn: slow });
  if (at.path !== path) setAt({ path, drawn: slow });
  useEffect(() => {
    const name = (event: Event) => setTitle((event as CustomEvent).detail);
    const draw = () => setAt((now) => ({ ...now, drawn: true }));
    addEventListener("parts:title", name);
    addEventListener("parts:drawn", draw);
    return () => {
      removeEventListener("parts:title", name);
      removeEventListener("parts:drawn", draw);
    };
  }, []);
  return { title, drawn: at.drawn };
}

/** An office has faults and tables, no stack. */
const Office = () => (
  <Place id="week" title="To fix" fact="4" paint="accent" low sign={<Users />}>
    <Group name="This week">
      <RowList label="This week">
        {["Northshore", "Drop-in", "Wolves", "Fog Hawks"].map((name) => (
          <ListRow key={name} name={name} meta="Ice Owls, 11 in" />
        ))}
      </RowList>
    </Group>
  </Place>
);

const ROWS = Array.from({ length: 24 }, (_, index) => `Row ${index + 1}`);

function Other() {
  const router = useRouter();
  const { here } = useFrame();
  const path = useLocation({ select: ({ pathname }) => pathname });
  const later = useLater(path);
  const name = later.title ?? here?.name ?? path.slice(1);
  if (name === "Iceplex")
    return (
      <Place id={path} title={name} paint="black" bare>
        <div style={{ padding: "7rem var(--pad)" }}>
          <MapIcon /> Rink 2, Room 3
        </div>
      </Place>
    );
  const full = name === "My season";
  return (
    <Place
      id={path}
      title={full ? "Ice Owls" : name}
      paint={full ? { team: "#7fd6f7", second: "#04182e" } : "accent"}
      low={!full}
      sign={<Users />}
      fact={full ? "Winter" : here?.fact?.text}
      poster={full && <Poster lines={["7–3–1"]} cap={0.2} />}
    >
      <Group name="This week" fact="4">
        <RowList label="This week">
          {(later.drawn ? ROWS : []).map((row) => (
            <ListRow
              key={row}
              name={row}
              meta="Iceplex Rink 2"
              open={
                <button
                  type="button"
                  onClick={() =>
                    void router.history.push(
                      router.buildLocation({ to: "/my-season" as "/" }).href,
                    )
                  }
                />
              }
            />
          ))}
        </RowList>
      </Group>
      <Note />
      {full && <Beside />}
    </Place>
  );
}

/** For `frame.html?app=&volume=&jobs=&signal=off&level=`. */
export function start() {
  const page = document.documentElement;
  page.dataset.app = app;
  page.dataset.volume = volume;
  page.dataset.theme = "app";
  // A server of files knows no other page: `?at=/calendar` starts there.
  const base = "/web/parts/frame.html";
  const at = query.get("at");
  if (at && location.pathname === base)
    window.history.replaceState(null, "", `${base}${at}${location.search}`);
  const root = createRootRoute({ component: App });
  const history = browserHistory();
  const router = createRouter({
    history,
    basepath: base,
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "/", component: First }),
      createRoute({ getParentRoute: () => root, path: "$", component: Other }),
    ]),
    scrollRestoration: true,
    defaultViewTransition: pageMoves(history.lastMove),
  });
  connectLayers(history, router);
  const element = document.getElementById("root");
  if (element)
    createRoot(element).render(
      <ComponentProvider onLayer={onLayer}>
        <RouterProvider router={router as never} />
      </ComponentProvider>,
    );
}

/** In the list of parts: the page itself, in a window of its own. */
export const states: States = {
  "The whole frame": () => (
    <iframe
      title="Frame"
      src={`/web/parts/frame.html${location.search}`}
      style={{ inlineSize: "100%", blockSize: "46rem", border: 0 }}
    />
  ),
};
