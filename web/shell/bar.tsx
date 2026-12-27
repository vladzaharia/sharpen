import { ListTodo, Search } from "lucide-react";
import type { CSSProperties, MouseEvent, ReactNode } from "react";
import type { Entry } from "../../src/shell/directory";
import type { Level } from "../../src/shell/level";
import { trainingName } from "../../src/shell/level";
import type { Bar as Places } from "../../src/shell/places";
import { HoneMark } from "../apps/hone/mark";
import { PlaceSign } from "./sign";
import type { Tally } from "./stage";

/** What the training place showed here last, as `public/asset-guard.js` or this page noted it. */
export function recalledTraining(): Level | undefined {
  const kept =
    typeof document === "undefined"
      ? undefined
      : document.documentElement.dataset.training;
  return kept === "plus" ? "plus" : kept === "training" ? "basic" : undefined;
}

/** Above this number a count is easier to read than slats. */
const MOST = 6;

/** What waits in Next: a slat a job, lit when it is done. */
export function Slats({ seen, left, done }: Tally) {
  if (!seen.length) return null;
  return (
    <span className="shell-bar__slats">
      <span className="sr-only">, {left || "nothing"} left</span>
      {seen.length > MOST ? (
        <b aria-hidden="true">{left}</b>
      ) : (
        seen.map(({ id }, index) => (
          <i key={id} data-done={index < done || undefined} />
        ))
      )}
    </span>
  );
}

export type BarPlace = "next" | "main" | "training" | "everything";

/** Under 768 px: the four places, a sign over its word. */
export function Bar({
  places: { next, first, main, training },
  level,
  at,
  count,
  hrefOf,
  onGo,
  onEverything,
}: {
  places: Places;
  level: Level | undefined;
  /** The one that is lit. */
  at: BarPlace | undefined;
  count: Tally;
  hrefOf(to: string): string;
  onGo(event: MouseEvent<HTMLAnchorElement>, to: string): void;
  onEverything(): void;
}) {
  const link = (id: BarPlace, to: string, sign: ReactNode, word: string) => (
    <a
      key={id}
      className="shell-bar__place"
      href={hrefOf(to)}
      // The middle place is named in full: a tour points at it.
      data-tour={id === "main" ? "shell-main" : `shell-${id}`}
      aria-current={at === id ? "page" : undefined}
      onClick={(event) => onGo(event, to)}
    >
      <span className="shell-bar__sign">{sign}</span>
      <span>{word}</span>
      {id === "next" && count.seen.length > 0 && (
        <span className="sr-only">, {count.left || "nothing"} left</span>
      )}
    </a>
  );
  const entry = (id: BarPlace, { to, sign, name }: Entry) =>
    link(id, to, <PlaceSign sign={sign} name={name} />, name);
  const all: BarPlace[] = [
    "next",
    "main",
    ...(training ? (["training"] as const) : []),
    "everything",
  ];
  const index = at ? all.indexOf(at) : -1;
  const drawn = level ?? recalledTraining();
  return (
    <nav
      className="shell-bar"
      data-night=""
      aria-label="Places"
      data-first={index === 0 || undefined}
      data-last={index === all.length - 1 || undefined}
      style={
        { "--of": all.length, "--at": Math.max(index, 0) } as CSSProperties
      }
    >
      {index >= 0 && (
        <span className="shell-bar__thumb" aria-hidden="true">
          <i />
        </span>
      )}
      {first
        ? entry("next", first)
        : link(
            "next",
            next,
            count.seen.length ? (
              <span aria-hidden="true">
                <Slats {...count} />
              </span>
            ) : (
              <ListTodo aria-hidden="true" />
            ),
            "Next",
          )}
      {main ? entry("main", main) : <span className="shell-bar__place" />}
      {/* Until the team is known it is what was here last, as in the first frame. */}
      {training &&
        (drawn ? (
          link(
            "training",
            training.to,
            drawn === "plus" ? (
              <HoneMark plus size={24} />
            ) : (
              <PlaceSign sign={training.sign} name={training.name} />
            ),
            trainingName(drawn),
          )
        ) : (
          <span className="shell-bar__place" />
        ))}
      <button
        type="button"
        className="shell-bar__place"
        data-tour="shell-everything"
        aria-expanded={at === "everything"}
        onClick={onEverything}
      >
        <span className="shell-bar__sign">
          <Search aria-hidden="true" />
        </span>
        <span>Everything</span>
      </button>
    </nav>
  );
}
