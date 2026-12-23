import { ChevronDown, Search, TriangleAlert, X } from "lucide-react";
import { type ReactNode, type Ref, useId } from "react";
import { Poster } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { RULEBOOK, RULES_SEARCH } from "../../../src/copy";
import { useFrame } from "../../shell/frame";
import { Touches } from "../../shell/side";
import { Styles } from "../../shell/styles";
import season from "../player/season.css?url";
import { useFieldTop } from "./field-top";

export type Seek = {
  ref?: Ref<HTMLInputElement>;
  text: string;
  change: (text: string) => void;
  /** Enter opens the first rule found. */
  enter?: () => void;
};

/** The search over every view of the book, the paint under it, and what stands beside it. */
export function BookFrame({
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
  view: "book" | "list" | "rule" | "none";
  paint: Paint;
  seek?: Seek;
  /** Leads back to the whole book. */
  here?: () => void;
  /** The way back to the game it was opened from, where the header has none. */
  back?: ReactNode;
  topic?: string;
  onTopics?: () => void;
  of?: string;
  beside?: { title: string; body: ReactNode };
  /** The list below the paint. */
  under?: ReactNode;
  children?: ReactNode;
}) {
  const { pane } = useFrame();
  const field = useId();
  useFieldTop(paint);
  // The topics already stand beside the book.
  const topics = onTopics && !(pane && view !== "rule");
  return (
    <>
      <Styles href={season} />
      <div
        className="stride-season rally-rulebook"
        data-view={view}
        data-full={!beside || undefined}
      >
        <div
          className="stride-season__over rally-rulebook__over"
          {...paintProps(paint)}
        >
          <search className="rally-rulebook__find">
            <Search aria-hidden />
            <input
              ref={seek?.ref}
              id={field}
              type="search"
              aria-label={RULES_SEARCH}
              placeholder={RULES_SEARCH}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="search"
              disabled={!seek}
              value={seek?.text ?? ""}
              onChange={(event) => seek?.change(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && seek?.text) {
                  event.preventDefault();
                  seek.change("");
                } else if (event.key === "Enter" && seek?.text.trim())
                  seek.enter?.();
              }}
            />
            {seek?.text && (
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
          <div className="stride-season__row">
            {here ? (
              <button type="button" onClick={here}>
                {RULEBOOK}
              </button>
            ) : (
              <p>{RULEBOOK}</p>
            )}
            {pane && back}
            {(topics || !seek) && !(pane && view === "none") && (
              <button
                type="button"
                aria-haspopup="dialog"
                disabled={!onTopics}
                onClick={onTopics}
              >
                {topic || "All topics"}
                <ChevronDown data-chevron aria-hidden />
              </button>
            )}
          </div>
        </div>
        {children && (
          <div className="stride-season__hero" {...paintProps(paint)}>
            {children}
          </div>
        )}
        {under && <div className="rally-rulebook__under">{under}</div>}
        {beside && !pane && (
          <div className="stride-season__rest">{beside.body}</div>
        )}
      </div>
      {beside && pane && (
        <Touches of={of ?? view} title={beside.title} paint="black">
          <div>{beside.body}</div>
        </Touches>
      )}
    </>
  );
}

/** The ice of the book's front: a blue line and a circle, seen low. */
export const Sheet = () => <span className="rally-rulebook__ice" aria-hidden />;

/** Nothing to read here: what is so, large, and the one thing to do. */
export function Nothing({
  lines,
  says,
  trouble,
  action,
  plain = false,
}: {
  lines: string[];
  says?: string;
  trouble?: string;
  action?: { name: string; act: () => void };
  /** Under a search the words stand alone. */
  plain?: boolean;
}) {
  return (
    <>
      {trouble && (
        <div className="stride-season__trouble" role="alert">
          <TriangleAlert aria-hidden />
          {trouble}
        </div>
      )}
      {!plain && <Sheet />}
      <div
        className="rally-rulebook__nothing"
        data-plain={plain || undefined}
        {...paintProps("black")}
      >
        <Poster as="h2" lines={lines} cap={0.2} />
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
      </div>
    </>
  );
}
