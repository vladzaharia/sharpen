import { useLocation } from "@tanstack/react-router";
import { ArrowLeft, ChevronDown, Search, X } from "lucide-react";
import { type ComponentType, type ReactNode, type Ref, useId } from "react";
import { Net, Poster } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { FIND_RULE, RULEBOOK } from "../../../src/copy";
import season from "../../apps/player/season.css?url";
import { SIDE } from "../../shell/area";
import { useFrame } from "../../shell/frame";
import { Touches } from "../../shell/side";
import { Styles } from "../../shell/styles";
import front from "./front.css?url";
import play from "./play.css?url";
import styles from "./rulebook.css?url";
import signals from "./signals.css?url";

export type Seek = {
  ref?: Ref<HTMLInputElement>;
  text: string;
  change: (text: string) => void;
  /** Enter opens the first rule found. */
  enter?: () => void;
};

/** The search over a book that is there, the paint under it, and what stands beside it. */
export function BookFrame({
  Frame,
  view,
  paint,
  seek,
  here,
  back,
  topic,
  onTopics,
  of,
  beside,
  under,
  children,
}: {
  /** The page of the app it stands in. */
  Frame: ComponentType<{ paint: Paint; children: ReactNode }>;
  view: "book" | "topics" | "list" | "rule" | "none" | "failed";
  paint: Paint;
  seek?: Seek;
  /** Leads back to the whole book. */
  here?: () => void;
  /** The way back to where it was opened from, on the front only. */
  back?: ReactNode;
  topic?: string;
  onTopics?: () => void;
  of?: string;
  beside?: { title: string; body: ReactNode };
  /** The list below the paint. */
  under?: ReactNode;
  children?: ReactNode;
}) {
  const pane = useBeside();
  const { pane: wide } = useFrame();
  const field = useId();
  // A special theme dresses the app's own paint, and the header over it with it.
  const dress = paint === "accent";
  // The topics are in view on the front, and beside every list of a wide screen.
  const topics = onTopics && (view === "rule" || (view === "list" && !pane));
  return (
    <Frame paint={paint}>
      <Styles href={season} />
      <Styles href={styles} />
      <Styles href={front} />
      <Styles href={play} />
      <Styles href={signals} />
      <div
        className="stride-season parts-rulebook"
        data-view={view}
        data-taken={wide && !pane ? "" : undefined}
      >
        <div
          className="stride-season__over parts-rulebook__over"
          {...paintProps(paint)}
          data-dress={dress ? "flush" : undefined}
        >
          {seek && (
            <search className="parts-rulebook__find">
              <Search aria-hidden />
              <input
                ref={seek.ref}
                id={field}
                type="search"
                aria-label={FIND_RULE}
                placeholder={FIND_RULE}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                enterKeyHint="search"
                value={seek.text}
                onChange={(event) => seek.change(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && seek.text) {
                    event.preventDefault();
                    seek.change("");
                  } else if (event.key === "Enter" && seek.text.trim())
                    seek.enter?.();
                }}
              />
              {seek.text && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={(event) => {
                    seek.change("");
                    event.currentTarget.parentElement
                      ?.querySelector("input")
                      ?.focus();
                  }}
                >
                  <X aria-hidden />
                </button>
              )}
            </search>
          )}
          <div className="stride-season__row">
            {here ? (
              <button type="button" onClick={here}>
                <ArrowLeft aria-hidden />
                {RULEBOOK}
              </button>
            ) : (
              back && <span className="parts-rulebook__back">{back}</span>
            )}
            {topics && (
              <button type="button" aria-haspopup="dialog" onClick={onTopics}>
                {topic || "All topics"}
                <ChevronDown data-chevron aria-hidden />
              </button>
            )}
          </div>
        </div>
        {view === "failed" && (
          <div className="parts-rulebook__failed" {...paintProps(paint)}>
            {children}
          </div>
        )}
        {view !== "failed" && children && (
          <div
            className="stride-season__hero"
            {...paintProps(paint)}
            data-dress={dress ? "" : undefined}
          >
            {children}
          </div>
        )}
        {under && <div className="parts-rulebook__under">{under}</div>}
        {beside && !pane && (
          <div className="stride-season__rest">{beside.body}</div>
        )}
      </div>
      {beside && pane && (
        <Touches of={of ?? view} title={beside.title} paint="black">
          <div>{beside.body}</div>
        </Touches>
      )}
    </Frame>
  );
}

/** The room beside the book. A place that is open there has it, as Settings does when the
 * book was opened from it: then the topics stand under the page. */
export function useBeside() {
  const { pane } = useFrame();
  const taken = useLocation({
    select: ({ search }) => !!(search as Record<string, unknown>)[SIDE],
  });
  return taken ? null : pane;
}

/** Nothing to read here: what is so, large, the one thing to do, and an empty goal on the ice. */
export function Nothing({
  lines,
  says,
  action,
  children,
  plain = false,
}: {
  lines?: string[];
  says?: string;
  action?: { name: string; act: () => void };
  /** A way on that is a link. */
  children?: ReactNode;
  /** Under a search the words stand alone. */
  plain?: boolean;
}) {
  return (
    <>
      <div className="parts-rulebook__nothing" data-plain={plain || undefined}>
        {lines && <Poster as="h2" lines={lines} cap={0.2} />}
        {says && <p>{says}</p>}
        {action && (
          <button
            type="button"
            className={buttonClass({ variant: "primary", size: "big" })}
            onClick={action.act}
          >
            {action.name}
          </button>
        )}
        {children}
      </div>
      {!plain && (
        <div
          className="parts-rulebook__ice"
          aria-hidden
          {...paintProps("snow")}
        >
          {/* The line, the crease and the goal climb together, so the posts meet the ice. */}
          <div>
            <i />
            <Net>{null}</Net>
          </div>
        </div>
      )}
    </>
  );
}
