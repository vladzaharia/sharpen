import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { Button, Crest, Poster, Sweater } from "../../../packages/ui/src";
import { PLACE } from "../../../packages/ui/src/numerals";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { SHIRT, SLEEVE } from "../../../packages/ui/src/sweater";
import { clubCrest } from "../../brand";
import { ApiError } from "../../client";
import { useSignal } from "../../offline/signal";
import { lookOf } from "../../parts/season/look";
import { WordsWait } from "../../parts/season/waits";
import { Failed } from "../../shell/failed";
import { usePlayerIdentity } from "./identity";

/** The back of the sweater as Home draws it: the page is its cloth, and name and number are sewn on. */
export type Sewn = {
  cloth(waiting?: boolean): ReactNode;
  back(who?: { name?: string; number?: string }): ReactNode;
  /** Home's own form of a person who could not be read. */
  failed?(stop: Stop): ReactNode;
};

/** Why nobody is shown, and the way to ask again. */
export type Stop = {
  lost: boolean;
  error: Error | null;
  /** The server's words about a refusal. */
  said?: string;
  busy: boolean;
  again(): void;
};

type Answer = {
  error: Error | null;
  isError: boolean;
  isPaused: boolean;
  isFetching: boolean;
  refetch(): unknown;
};

/** My profile without its person. It keeps the frame of the page while it waits. In Stride it
 * fails as every page there does; on Home the sweater says that it did not load. */
export function Unread({
  read,
  sewn,
  onPaint,
  onUnread,
}: {
  read: Answer;
  sewn?: Sewn;
  /** The field it stands on; none while it waits. */
  onPaint?(paint: Paint | undefined): void;
  onUnread?(unread: boolean): void;
}) {
  const { on } = useSignal();
  const now =
    read.isError || read.isPaused
      ? on && !read.isPaused
        ? "failed"
        : "lost"
      : undefined;
  // While it is asked again the words stay: only an answer takes them away.
  const [last, setLast] = useState(now);
  if (now && now !== last) setLast(now);
  const state = now ?? last;
  const { ownTeam, teams = [undefined] } = usePlayerIdentity();
  const look = lookOf(ownTeam, true);
  const key = sewn
    ? undefined
    : JSON.stringify(
        state ? (state === "lost" ? "black" : "accent") : look.hero,
      );
  const paint = useMemo(
    () => (key ? (JSON.parse(key) as Paint) : undefined),
    [key],
  );
  useLayoutEffect(() => onPaint?.(paint), [paint, onPaint]);
  useEffect(() => {
    if (!state) return;
    onUnread?.(true);
    return () => onUnread?.(false);
  }, [state, onUnread]);
  const refused =
    read.error instanceof ApiError &&
    read.error.status < 500 &&
    !read.error.foreign
      ? read.error.message
      : undefined;
  const busy = read.isFetching && !read.isPaused;
  const again = () => void read.refetch();
  if (state && sewn?.failed)
    return sewn.failed({
      lost: state === "lost",
      error: read.error,
      said: refused,
      busy,
      again,
    });
  if (!sewn)
    return (
      <div
        className="stride-season__hero stride-me__hero"
        {...(paint && paintProps(paint))}
        data-unread={state ?? "wait"}
        aria-busy={!state}
      >
        {state ? (
          <Failed
            under
            scene="unread"
            what="your profile"
            error={read.error}
            online={state !== "lost"}
            retry={again}
          />
        ) : (
          <>
            <div className="stride-season__none stride-me__card">
              <Sweater number="" colors={look.dark} />
              <WordsWait bare lines={["First", "Last"]} />
            </div>
            {teams.length > 0 && (
              <div
                className="stride-season__card-foot stride-me__teams"
                {...paintProps(look.foot)}
                aria-hidden="true"
              >
                <ul>
                  {teams.map((team, index) => (
                    <li key={team?.id ?? index}>
                      {team && (
                        <>
                          <Crest team={clubCrest(team)} size={36} decorative />
                          <b>{team.name}</b>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <span className="sr-only" role="status">
              Loading
            </span>
          </>
        )}
      </div>
    );
  return (
    <div
      className="stride-season__hero stride-me__hero"
      data-unread={state ?? "wait"}
      data-sewn=""
      aria-busy={!state}
    >
      {sewn.cloth(!state)}
      {state ? (
        <>
          <div className="stride-season__none stride-me__card">
            <Outline />
            <div role="alert" className="stride-me__said">
              <Poster
                as="h2"
                lines={
                  state === "lost"
                    ? ["No", "signal"]
                    : ["Couldn’t load", "your profile"]
                }
              />
              {refused && <p className="stride-me__plays">{refused}</p>}
            </div>
          </div>
          <div
            className="stride-season__card-foot stride-me__teams"
            {...paintProps("black")}
          >
            <Button
              variant="primary"
              size="big"
              wide
              disabled={busy}
              onClick={again}
            >
              Try again
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="stride-me__back">{sewn.back()}</div>
          <span className="sr-only" role="status">
            Loading
          </span>
        </>
      )}
    </div>
  );
}

/** The sweater nobody is known to wear, with the two places its number would take. */
function Outline() {
  return (
    <span className="ui-sweater stride-me__outline" aria-hidden="true">
      <svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">
        <path d={SLEEVE} />
        <path d={SLEEVE} transform="translate(200 0) scale(-1 1)" />
        <path d={SHIRT} />
        {[57, 103].map((x) => (
          <path
            key={x}
            d={PLACE}
            transform={`translate(${x} 72) scale(0.44)`}
          />
        ))}
      </svg>
    </span>
  );
}
