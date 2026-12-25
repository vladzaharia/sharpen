import { ChevronDown, Search, X } from "lucide-react";
import { type ComponentType, type ReactNode, type Ref, useId } from "react";
import { Failure, Net, Poster } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { FIND_RULE, RULEBOOK } from "../../../src/copy";
import season from "../../apps/player/season.css?url";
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

/** The search over every view of the book, the paint under it, and what stands beside it. */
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
  view: "book" | "topics" | "list" | "rule" | "none";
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
  // A special theme dresses the app's own paint, and the header over it with it.
  const dress = paint === "accent";
  // With no number to show, the topics are the page itself.
  const side = pane && view !== "topics";
  // The topics already stand beside the book.
  const topics = onTopics && !(pane && view !== "rule");
  return (
    <Frame paint={paint}>
      <Styles href={season} />
      <Styles href={styles} />
      <Styles href={front} />
      <Styles href={play} />
      <Styles href={signals} />
      <div className="stride-season parts-rulebook" data-view={view}>
        <div
          className="stride-season__over parts-rulebook__over"
          {...paintProps(paint)}
          data-dress={dress ? "flush" : undefined}
        >
          <search className="parts-rulebook__find">
            <Search aria-hidden />
            <input
              ref={seek?.ref}
              id={field}
              type="search"
              aria-label={FIND_RULE}
              placeholder={FIND_RULE}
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
            {back && <span className="parts-rulebook__back">{back}</span>}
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
          <div
            className="stride-season__hero"
            {...paintProps(paint)}
            data-dress={dress ? "" : undefined}
          >
            {children}
          </div>
        )}
        {under && <div className="parts-rulebook__under">{under}</div>}
        {beside && !side && (
          <div className="stride-season__rest">{beside.body}</div>
        )}
      </div>
      {beside && side && (
        <Touches of={of ?? view} title={beside.title} paint="black">
          <div>{beside.body}</div>
        </Touches>
      )}
    </Frame>
  );
}

/** The ice where nothing stands: a blue line and a circle, seen low. */
export const Sheet = ({ children }: { children?: ReactNode }) => (
  <div className="parts-rulebook__ice" aria-hidden>
    {children}
  </div>
);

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
      {trouble && <Failure error={trouble} />}
      {!plain && (
        <Sheet>
          <Net>{null}</Net>
        </Sheet>
      )}
      <div
        className="parts-rulebook__nothing"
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
