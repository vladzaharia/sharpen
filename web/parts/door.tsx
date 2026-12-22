import {
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { IdCard, KeyRound, Palette } from "lucide-react";
import { createRoot } from "react-dom/client";
import { ComponentProvider, ListRow, RowList } from "../../packages/ui/src";
import { Door } from "../shell/door";
import door from "../shell/door.css?url";
import { browserHistory } from "../shell/history";
import { Place } from "../shell/place";
import place from "../shell/place.css?url";
import signalStyle from "../shell/signal.css?url";
import { Styles } from "../shell/styles";
import type { States } from "./main";

/** `?server=0` a guest, `?rows=30` a long page, `?bare=1`, `?signal=off`. */
const query = new URLSearchParams(location.search);
const rows = Number(query.get("rows") ?? 3);
const bare = query.get("bare") === "1";

function Page() {
  const content = (
    <RowList label="Servers">
      {Array.from({ length: rows }, (_, at) => (
        <ListRow key={String(at)} name={`Server ${at + 1}`} />
      ))}
    </RowList>
  );
  return (
    <>
      <Styles href={signalStyle} />
      <Styles href={place} />
      <Styles href={door} />
      <Door
        signal={{
          on: query.get("signal") !== "off",
          waiting: 0,
          retry: async () => false,
        }}
        server={
          query.get("server") !== "0" && <button type="button">Lakeside</button>
        }
        actions={
          <>
            <button type="button">
              <IdCard size={19} aria-hidden />
              My profile
            </button>
            <button type="button">
              <KeyRound size={19} aria-hidden />
              Account
            </button>
            <button type="button">
              <Palette size={19} aria-hidden />
              Theme
            </button>
          </>
        }
        footer={
          <nav className="shell-door__links" aria-label="Help">
            <a href="#guides">Guides</a> <a href="#terms">Terms</a>{" "}
            <a href="#privacy">Privacy</a>
          </nav>
        }
      >
        <Place id="door" title="My apps" paint="accent" low={!bare} bare={bare}>
          {content}
        </Place>
      </Door>
    </>
  );
}

export function start() {
  const root = document.getElementById("root");
  if (!root) throw new Error("No root");
  const router = createRouter({
    routeTree: createRootRoute({ component: Page, notFoundComponent: Page }),
    history: browserHistory(),
  });
  createRoot(root).render(
    <ComponentProvider>
      <RouterProvider router={router} />
    </ComponentProvider>,
  );
}

export const states: States = {
  "The door": () => (
    <iframe
      title="Door"
      src={`/web/parts/door.html${location.search}`}
      style={{ inlineSize: "100%", blockSize: "46rem", border: 0 }}
    />
  ),
};
