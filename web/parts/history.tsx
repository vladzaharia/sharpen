import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  type RouterHistory,
  RouterProvider,
  useBlocker,
  useLocation,
  useRouter,
} from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { createRoot } from "react-dom/client";
import { Modal } from "../../packages/ui/src";
import { guardEdge } from "../shell/edge";
import { browserHistory } from "../shell/history";
import { connectLayers, useBackCloses, useLayer } from "../shell/layers";
import { rememberFor, useRemembered } from "../shell/memory";

declare global {
  interface Window {
    /** Every page the router loaded, and every pointer event a part heard. */
    heard: string[];
  }
}
window.heard = [];

/** A dialog as `ComponentProvider` will connect it. */
function Layer({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => unknown;
  children?: ReactNode;
}) {
  useBackCloses(true, onClose);
  return (
    <Modal title={title} onClose={onClose}>
      {children}
    </Modal>
  );
}

function useGo(): RouterHistory & { to(path: string): void } {
  const router = useRouter();
  return {
    ...router.history,
    to: (path) => router.history.push(router.history.createHref(path)),
  };
}

const at = (path: string) => `/history.html${path}`;

function Filters({ onClose }: { onClose: () => void }) {
  const go = useGo();
  const [confirm, setConfirm] = useState(false);
  return (
    <Layer title="Filters" onClose={onClose}>
      <button type="button" onClick={() => setConfirm(true)}>
        Clear all
      </button>
      <button
        type="button"
        onClick={() => {
          onClose();
          go.to(at("/players"));
        }}
      >
        Close, then players
      </button>
      <button
        type="button"
        onClick={() => {
          onClose();
          setTimeout(() => go.to(at("/players")));
        }}
      >
        Close, a moment, then players
      </button>
      <button
        type="button"
        onClick={() => go.replace(at("/games?q=owls"), undefined)}
      >
        Only Owls
      </button>
      <Link to="/players">All players</Link>
      <button
        type="button"
        onClick={() => {
          location.href = "/slow";
          setTimeout(onClose, 60);
        }}
      >
        Close while leaving
      </button>
      <button
        type="button"
        onClick={() => {
          window.history.back();
          onClose();
        }}
      >
        Close during Back
      </button>
      {confirm && (
        <Layer title="Clear filters?" onClose={() => setConfirm(false)}>
          <button type="button" onClick={() => go.to(at("/players"))}>
            Clear and open players
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirm(false);
              onClose();
            }}
          >
            Clear
          </button>
        </Layer>
      )}
    </Layer>
  );
}

/** Like the menus of today: it writes an entry of its own and goes back to close. */
function OwnEntry() {
  const router = useRouter();
  const open = useLocation({ select: ({ search }) => "player" in search });
  return (
    <>
      <button
        type="button"
        onClick={() => router.history.push(at("/games?player=8"))}
      >
        Player 8
      </button>
      {open && (
        <Layer title="Player 8" onClose={() => router.history.back()}>
          <button
            type="button"
            onClick={() => router.history.push(at("/games?player=9"))}
          >
            Player 9
          </button>
        </Layer>
      )}
    </>
  );
}

function Draft() {
  const [dirty, setDirty] = useState(false);
  const question = useBlocker({
    shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname,
    disabled: !dirty,
    enableBeforeUnload: false,
    withResolver: true,
  });
  return (
    <>
      <label>
        <input
          type="checkbox"
          checked={dirty}
          onChange={(event) => setDirty(event.target.checked)}
        />
        Unsaved
      </label>
      {question.status === "blocked" && (
        <Layer title="Leave?" onClose={question.reset}>
          <button type="button" onClick={question.proceed}>
            Leave
          </button>
        </Layer>
      )}
    </>
  );
}

function Everything() {
  const { open, close } = useLayer("everything");
  if (!open) return null;
  return (
    <Layer title="Everything" onClose={close}>
      <Link to="/players">Everything: players</Link>
      <Link to="/games">Everything: games</Link>
    </Layer>
  );
}

function Page({ name }: { name: string }) {
  const [filters, setFilters] = useState(false);
  const [busy, setBusy] = useState(false);
  const [week, setWeek] = useRemembered(`${name}.week`, 1);
  const query = useLocation({ select: ({ searchStr }) => searchStr });
  return (
    <main id="main" style={{ minHeight: "300vh" }}>
      <h1>
        {name}
        {query}
      </h1>
      <div style={{ position: "sticky", top: 0 }}>
        <button type="button" onClick={() => setFilters(true)}>
          Filters
        </button>
        <button type="button" onClick={() => setBusy(true)}>
          Save
        </button>
        <button type="button" onClick={() => setWeek((shown) => shown + 1)}>
          Week {week}
        </button>
        <OwnEntry />
        <Draft />
        <nav>
          <Link to="/">Home</Link>
          <Link to="/games">Games</Link>
          <Link to="/players">Players</Link>
        </nav>
      </div>
      {filters && <Filters onClose={() => setFilters(false)} />}
      {busy && (
        <Layer title="Saving" onClose={() => false}>
          <button type="button" onClick={() => setBusy(false)}>
            Saved
          </button>
        </Layer>
      )}
    </main>
  );
}

function Shell() {
  const { show } = useLayer("everything");
  return (
    <>
      <a href="#main">Skip to content</a>
      <button type="button" onClick={show}>
        Everything
      </button>
      <Outlet />
      <Everything />
    </>
  );
}

function Root() {
  const [server, setServer] = useState(1);
  return (
    <>
      <div key={server}>
        <Shell />
      </div>
      <button
        type="button"
        id="server"
        onClick={() => {
          rememberFor(`server ${server + 1}`);
          setServer(server + 1);
        }}
      >
        Server {server}
      </button>
    </>
  );
}

const root = createRootRoute({ component: Root });
const page = (path: string, name: string) =>
  createRoute({
    getParentRoute: () => root,
    path,
    component: () => <Page name={name} />,
  });
const history = browserHistory();
const router = createRouter({
  history,
  basepath: "/history.html",
  scrollRestoration: true,
  routeTree: root.addChildren([
    page("/", "Home"),
    page("/games", "Games"),
    page("/players", "Players"),
  ]),
});
router.subscribe("onBeforeLoad", ({ toLocation }) => {
  window.heard.push(toLocation.href);
});
connectLayers(history, router);
guardEdge();
for (const type of [
  "pointerdown",
  "pointermove",
  "pointerup",
  "touchstart",
  "touchmove",
  "touchend",
])
  document.addEventListener(type, () => window.heard.push(type));

const container = document.getElementById("root");
if (container) createRoot(container).render(<RouterProvider router={router} />);
