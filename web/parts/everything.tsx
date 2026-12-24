import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "../../packages/ui/src";
import type { Volume } from "../../packages/ui/src/tokens";
import type { AppId } from "../../src/core/app-names";
import { entriesFor } from "../../src/shell/directory";
import type { Level } from "../../src/shell/level";
import { placeOf } from "../../src/shell/places";
import { Everything, useEverything } from "../shell/everything";
import everything from "../shell/everything.css?url";
import find from "../shell/find.css?url";
import { type Frame, FrameContext, PaneContext } from "../shell/frame";
import { browserHistory } from "../shell/history";
import { connectLayers } from "../shell/layers";
import { SignTeams } from "../shell/sign";
import { Styles } from "../shell/styles";
import type { States } from "./main";
import { samples, teams } from "./samples";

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
    views: null,
    quiet: null,
    openEverything: show,
  };
  return (
    <FrameContext value={frame}>
      <PaneContext value={frame}>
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
  Places: () => <RouterProvider router={router as never} />,
};
