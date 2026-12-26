import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { useId, useState, useSyncExternalStore } from "react";
import {
  Button,
  ComponentProvider,
  ConfirmDialog,
  Field,
  Group,
  Options,
  SelectField,
} from "../../packages/ui/src";
import type { Volume } from "../../packages/ui/src/tokens";
import { type Frame, FrameContext, PaneContext } from "../shell/frame";
import { browserHistory } from "../shell/history";
import { connectLayers, onLayer, useLayer } from "../shell/layers";
import { Plain } from "../shell/plain";
import { Task, Touches } from "../shell/side";
import type { States } from "./main";

const query = new URLSearchParams(location.search);
/** `?full` gives the stand-in the whole window, as the shell has it. */
const full = query.has("full");
const wideQuery = matchMedia("(min-width: 68.75em)");
const useWide = () =>
  useSyncExternalStore(
    (changed) => {
      wideQuery.addEventListener("change", changed);
      return () => wideQuery.removeEventListener("change", changed);
    },
    () => wideQuery.matches,
  );

/** A stand-in for the shell: a directory from 768 px, a third pane from 1100. */
const layout = `
.side-frame { --head: 64px; position: relative; display: flex; block-size: 48rem; overflow: clip; background: var(--ground); }
.side-frame[data-full] { position: fixed; z-index: 5; inset: 0; block-size: auto; }
.side-frame > nav, .side-frame > aside { display: none; }
.side-frame__main { flex: 1; min-inline-size: 0; overflow: auto; padding: var(--head) var(--pad) var(--pad); align-content: start; }
.side-frame__quiet { display: flex; flex-wrap: wrap; align-items: start; gap: 8px; }
@media (min-width: 48em) {
  :root { --aisle: max(300px, min(18.75rem, 34vw)); }
  .side-frame > nav { display: block; inline-size: var(--aisle); padding: var(--pad); background: #000; }
}
@media (min-width: 68.75em) {
  .side-frame { --lean: calc(48rem * var(--tan, 0)); }
  .side-frame[data-full] { --lean: calc(100dvh * var(--tan, 0)); }
  .side-frame > aside { display: block; position: relative; inline-size: calc(clamp(400px, 31vw, 560px) + var(--lean)); margin-inline-start: calc(var(--lean) * -1); background: #000; clip-path: polygon(var(--lean) 0, 100% 0, 100% 100%, 0 100%); }
}
`;

const rink = (
  <div
    className="layer-fill"
    style={{ background: "#f8fbfc", color: "#04182e", aspectRatio: "85 / 60" }}
  >
    <svg viewBox="0 0 340 240" aria-label="Line 2" role="img">
      <path d="M0 200H340" stroke="#d01f36" strokeWidth="2" />
      {[85, 255].map((x) => (
        <circle
          key={x}
          cx={x}
          cy="130"
          r="55"
          fill="none"
          stroke="#d01f36"
          strokeWidth="2"
        />
      ))}
      <text x="96" y="68" fontSize="40" fontWeight="900" fill="#1c50a8">
        Line 2
      </text>
    </svg>
  </div>
);

function Note({ close }: { close: () => void }) {
  const form = useId();
  const [when, setWhen] = useState("time");
  // `?busy`: saving never ends.
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  return (
    <Task
      title="Add note"
      onClose={close}
      busy={busy}
      footer={
        <Button type="submit" form={form} variant="primary">
          Save
        </Button>
      }
    >
      <form
        id={form}
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (query.has("busy")) setBusy(true);
          else close();
        }}
      >
        <SelectField
          label="When"
          value={when}
          onValueChange={setWhen}
          options={[
            { value: "time", label: "On time" },
            { value: "late", label: "Running late" },
          ]}
        />
        <Field label="Note" hint="Hollander and Dolo see it">
          <textarea name="note" rows={3} placeholder="Bringing the good tape" />
        </Field>
        <Button onClick={() => setAsking(true)}>Clear note</Button>
        {asking && (
          <ConfirmDialog
            title="Clear note?"
            confirm="Clear"
            tone="danger"
            cancel="Keep note"
            onClose={() => setAsking(false)}
            onConfirm={() => setAsking(false)}
          />
        )}
        {["Rink", "Locker room", "Jersey", "Ride", "Snacks", "Pucks"].map(
          (name) => (
            <Field key={name} label={name}>
              <input name={name} />
            </Field>
          ),
        )}
      </form>
    </Task>
  );
}

function Screen() {
  const wide = useWide();
  const [pane, setPane] = useState<HTMLElement | null>(null);
  const [quiet, setQuiet] = useState<HTMLElement | null>(null);
  const note = useLayer("task");
  const plain = useLayer("plain");
  const [game, setGame] = useState("tonight");
  const [asked, setAsked] = useState(false);
  const frame: Frame = {
    app: "player",
    level: "plus",
    volume: (query.get("volume") ?? "loud") as Volume,
    entries: [],
    answers: [],
    bar: [] as unknown as Frame["bar"],
    here: undefined,
    pane: wide ? pane : null,
    views: null,
    quiet: wide ? null : quiet,
    openEverything: () => {},
  };
  return (
    <FrameContext value={frame}>
      <PaneContext value={frame}>
        <style>{layout}</style>
        <div className="side-frame" data-full={full || undefined}>
          <nav aria-label="Places">Places</nav>
          <div className="side-frame__main stack">
            <p>{game === "tonight" ? "vs Northshore" : "vs Fog Hawks"}</p>
            <div className="side-frame__quiet" ref={setQuiet}>
              <Button onClick={note.show}>Add note</Button>
              <Button onClick={plain.show}>Calendar sync</Button>
              <Button
                onClick={() =>
                  setGame(game === "tonight" ? "wednesday" : "tonight")
                }
              >
                Next game
              </Button>
            </div>
          </div>
          <aside aria-label="Details" ref={setPane} />
        </div>
        <Touches
          of={game}
          title={game === "tonight" ? "Tonight" : "Wednesday"}
          fact="9:30 PM"
        >
          {rink}
          <Group name="Announcements">
            <p>Bring both jerseys, just in case.</p>
            <Field label="Reply">
              <input name="reply" />
            </Field>
          </Group>
          {["Who drives", "Beer", "Arrive", "Leave", "Puck drop", "Home"].map(
            (name) => (
              <Group key={name} name={name}>
                <p>Hollander, 8:30 PM</p>
                <Button onClick={() => setAsked(true)}>
                  {asked ? "Asked" : "Ask"} {name.toLowerCase()}
                </Button>
              </Group>
            ),
          )}
        </Touches>
        {note.open && <Note close={note.close} />}
        {plain.open && (
          <Plain title="Calendar sync" onClose={plain.close}>
            <Group name="Your calendar">
              <p>Ice Owls, 4 this week</p>
              <Field label="Remind me">
                <Options
                  name="remind"
                  options={[
                    { id: "day", name: "1 day before" },
                    { id: "hour", name: "2 hours before" },
                  ]}
                />
              </Field>
              <Button>Copy link</Button>
            </Group>
          </Plain>
        )}
      </PaneContext>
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
  Pane: () => (
    <ComponentProvider onLayer={onLayer}>
      <RouterProvider router={router as never} />
    </ComponentProvider>
  ),
};
