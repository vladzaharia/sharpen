import { type ComponentType, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { ComponentProvider } from "../../packages/ui/src";
import { volumes } from "../../packages/ui/src/tokens";

/** What each file here exports as `states`: a name and a component that draws it. */
export type States = Record<string, ComponentType>;

const files = import.meta.glob<States>(["./*.tsx", "!./main.tsx"], {
  import: "states",
});
const names = Object.keys(files).map((path) => path.slice(2, -4));
const query = new URLSearchParams(location.search);
const part = query.get("part") ?? names[0] ?? "";
const volume = query.get("volume") ?? "loud";
const address = (change: Record<string, string>) =>
  `?${new URLSearchParams({ part, volume, ...change })}`;

const states = await files[`./${part}.tsx`]?.();
if (!states) throw new Error(`web/parts/${part}.tsx has no states`);
document.documentElement.dataset.volume = volume;

const root = document.getElementById("root");
if (!root) throw new Error("No root");
createRoot(root).render(
  <ComponentProvider>
    <nav aria-label="Parts" className="actions">
      {[
        ...names.map((name) => ({ name, change: { part: name } })),
        ...Object.keys(volumes).map((name) => ({
          name,
          change: { volume: name },
        })),
      ].map(({ name, change }) => (
        <a
          key={name}
          className="button button--quiet"
          href={address(change)}
          aria-current={name === part || name === volume ? "true" : undefined}
        >
          {name}
        </a>
      ))}
    </nav>
    <main style={{ padding: "var(--pad)" }}>
      <h1>{part}</h1>
      {Object.entries(states).map(([name, State]) => (
        <Fragment key={name}>
          <h2>{name}</h2>
          <State />
        </Fragment>
      ))}
    </main>
  </ComponentProvider>,
);
