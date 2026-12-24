import {
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { KeyRound, Palette, UserRound } from "lucide-react";
import { createRoot } from "react-dom/client";
import {
  ComponentProvider,
  Field,
  ListRow,
  RowList,
} from "../../packages/ui/src";
import { SideArea, SideLink, type Sides } from "../shell/area";
import { Door } from "../shell/door";
import door from "../shell/door.css?url";
import { browserHistory } from "../shell/history";
import { connectLayers, onLayer } from "../shell/layers";
import { Place } from "../shell/place";
import place from "../shell/place.css?url";
import { Task } from "../shell/side";
import signalStyle from "../shell/signal.css?url";
import { Styles } from "../shell/styles";
import type { States } from "./main";

/** `?server=0` a guest, `?rows=30` a long page, `?bare=1`, `?signal=off`. */
const query = new URLSearchParams(location.search);
const rows = Number(query.get("rows") ?? 3);
const bare = query.get("bare") === "1";

/** What opens beside the page: the pane from 1100 px, a sheet below. */
type Closes = { onClose: () => void };
function Words({
  title,
  label,
  onClose,
}: Closes & Record<"title" | "label", string>) {
  return (
    <Task title={title} onClose={onClose}>
      <Field label={label}>
        <input name="words" />
      </Field>
    </Task>
  );
}
const sides: Sides = {
  profile: {
    title: "My profile",
    Side: ({ onClose }: Closes) => (
      <Words
        title="My profile"
        label="Name on your sweater"
        onClose={onClose}
      />
    ),
  },
  account: {
    title: "Account",
    Side: ({ onClose }: Closes) => (
      <Words title="Account" label="Email" onClose={onClose} />
    ),
  },
};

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
            <SideLink side="profile">
              <UserRound size={19} aria-hidden />
              My profile
            </SideLink>
            <SideLink side="account">
              <KeyRound size={19} aria-hidden />
              Account
            </SideLink>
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
        <SideArea sides={sides} />
      </Door>
    </>
  );
}

export function start() {
  const root = document.getElementById("root");
  if (!root) throw new Error("No root");
  const history = browserHistory();
  const router = createRouter({
    routeTree: createRootRoute({ component: Page, notFoundComponent: Page }),
    history,
  });
  connectLayers(history, router);
  createRoot(root).render(
    <ComponentProvider onLayer={onLayer}>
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
