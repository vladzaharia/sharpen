import { ArrowLeft } from "lucide-react";
import {
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  AnswerControl,
  Button,
  ListRow,
  Refusal,
  RowList,
  toast,
} from "../../../../packages/ui/src";
import type {
  TapAnswer,
  TapPress,
  TapShift,
} from "../../../../src/team/coaching/record/tap-types";
import { ApiError } from "../../../client";
import { useSignal } from "../../../offline/signal";
import { ReadContext } from "./context";
import {
  answeredShift,
  askedShift,
  asks,
  kept,
  notice,
  outdated,
  refused,
  shiftCount,
  skip,
  turn,
  type Visit,
  visit,
} from "./tap-visit";
import type { Desk } from "./use-desk";

const words: Record<TapAnswer, string> = { me: "Me", not: "Not me" };
const answers = [
  { value: "me", label: words.me },
  { value: "not", label: words.not },
] as const;

const drawn = (selector: string) => {
  const found = document.querySelector<HTMLElement>(selector);
  found?.focus({ preventScroll: true });
  found?.scrollIntoView({ block: "nearest", behavior: "instant" });
};

/** The reader's open shifts of one film, and the film while one is asked about.
 * `whole`: the film stands on its own page, and is not a clip. */
export function useIsYou(desk: Desk, whole: boolean) {
  const read = useContext(ReadContext)?.taps;
  const api = whole ? read : undefined;
  const { id, revision } = desk;
  const [held, hold] = useState<{ id: string; now: Visit }>();
  const [open, set] = useState(false);
  const [pending, wait] = useState<TapPress>();
  /** Counted up with every kept press: the record's own shifts follow. */
  const [answered, count] = useState(0);
  const [seen, see] = useState<readonly TapShift[]>([]);
  const [asked, askAgain] = useState(0);
  const alive = useRef(id);
  useEffect(() => {
    alive.current = id;
    return () => {
      alive.current = "";
    };
  }, [id]);
  const now = api && held?.id === id ? held.now : undefined;
  const update = (change: (now: Visit) => Visit) =>
    hold((held) => (held?.id === id ? { id, now: change(held.now) } : held));
  // A film without questions answers "not found": there is no row, and no word.
  // biome-ignore lint/correctness/useExhaustiveDependencies: both ask again
  useEffect(() => {
    if (!api) return;
    const stop = new AbortController();
    api
      .read(id, stop.signal)
      .then((taps) => {
        if (stop.signal.aborted) return;
        see((all) => [...all, ...taps.ask, ...taps.answered]);
        hold((held) => ({
          id,
          now: held?.id === id ? { ...held.now, taps } : visit(taps),
        }));
      })
      .catch((error) => {
        if (
          !stop.signal.aborted &&
          error instanceof ApiError &&
          error.status === 404
        )
          hold(undefined);
      });
    return () => stop.abort();
  }, [api, id, revision, asked]);

  const any = !!now && !!(now.taps.ask.length || now.taps.answered.length);
  if (open && !any) set(false);
  const standing = open && any;
  const question = standing ? asks(now) : undefined;

  // The film goes with the question: to the next one, and back after the last.
  const shift = question?.shift;
  const show = useEffectEvent(() => {
    if (question)
      desk.askPart({ start: question.clip.from, end: question.clip.to }, () =>
        set(false),
      );
    else desk.leaveAsked();
  });
  const had = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (had.current === shift) return;
    had.current = shift;
    show();
  }, [shift]);

  const send = async (press: TapPress) => {
    if (!api || pending) return;
    wait(press);
    update((now) => ({ ...now, said: undefined }));
    try {
      const taps = await api.press(id, press);
      if (alive.current !== id) return;
      see((all) => [...all, ...taps.ask, ...taps.answered]);
      count((n) => n + 1);
      update((now) => kept(now, taps, press));
      const word = notice(press);
      if (word)
        toast(word, "success", {
          scope: "hone-is-you",
          undo: () => void again({ shift: press.shift, answer: null }),
        });
    } catch (error) {
      if (alive.current !== id) return;
      if (error instanceof ApiError && error.status === 404) hold(undefined);
      else {
        update((now) => refused(now, error, press));
        if (outdated(error)) askAgain((n) => n + 1);
      }
    } finally {
      wait(undefined);
    }
  };
  // Undo is pressed later: it must not send what the page was then.
  const latest = useRef(send);
  useLayoutEffect(() => {
    latest.current = send;
  });
  const again = (press: TapPress) => latest.current(press);

  return {
    now,
    question,
    pending,
    open: standing,
    answered,
    /** My shifts as the server has them now: nothing until it said so. */
    mine: now && { starts: now.taps.mine, seen },
    press: send,
    skip: () => {
      if (!question || !now) return;
      const next = skip(now, question.shift);
      update(() => next);
      if (!asks(next) && !next.taps.answered.length) set(false);
    },
    play: () => {
      if (question) show();
    },
    show: () => {
      update(({ taps }) => visit(taps));
      set(true);
    },
    close: () => set(false),
  };
}
export type IsYou = ReturnType<typeof useIsYou>;

const row = ".hone-is-you__row button";

/** Under the reader's own figures: the way to the question. */
export function IsYouRow({ tap }: { tap: IsYou }) {
  const { now } = tap;
  if (!now || !(now.taps.ask.length || now.taps.answered.length)) return null;
  const { length } = now.taps.ask;
  return (
    <RowList
      label="Is this you?"
      cells={{ fact: true, last: true }}
      className="hone-is-you__row"
    >
      <ListRow
        name="Is this you?"
        fact={length ? shiftCount(length) : undefined}
        open={<button type="button" onClick={tap.show} />}
      />
    </RowList>
  );
}

/** What the last press was refused with, at one place whatever stands there. */
function Said({ tap, online }: { tap: IsYou; online: boolean }) {
  const said = tap.now?.said;
  const again = said?.again;
  return (
    <div className="hone-is-you__said">
      {said && <Refusal>{said.words}</Refusal>}
      {again && (
        <Button disabled={!online} onClick={() => void tap.press(again)}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** One shift, Me or Not me; under it what was answered. */
export function IsYouQuestion({ tap }: { tap: IsYou }) {
  const online = useSignal().on;
  const title = useRef<HTMLHeadingElement>(null);
  const { now, question, pending } = tap;
  useEffect(() => {
    drawn(".hone-is-you__title");
    // The row comes back with what stands under the film, a moment later.
    return () =>
      void setTimeout(() => {
        if (document.activeElement === document.body) drawn(row);
      });
  }, []);
  // The pressed answer went with the last question.
  useEffect(() => {
    if (!question && document.activeElement === document.body)
      title.current?.focus({ preventScroll: true });
  }, [question]);
  if (!now) return null;
  const { taps } = now;
  return (
    <section className="hone-is-you" aria-label="Is this you?">
      <header className="hone-is-you__head">
        <button
          type="button"
          className="hone-is-you__back"
          aria-label="Back"
          onClick={tap.close}
        >
          <ArrowLeft aria-hidden />
        </button>
        <h3 className="hone-is-you__title" ref={title} tabIndex={-1}>
          Is this you?
        </h3>
        {question && <span>{turn(now)}</span>}
      </header>
      {question ? (
        <>
          <p className="hone-is-you__shift" aria-live="polite">
            {askedShift(question)}
          </p>
          <AnswerControl
            label="Is this you?"
            options={answers}
            value={null}
            pending={pending?.shift === question.shift ? pending.answer : null}
            disabled={!online}
            onChange={(answer) =>
              void tap.press({
                shift: question.shift,
                answer: answer as TapAnswer,
              })
            }
          />
          <div className="hone-is-you__less">
            <Button variant="quiet" onClick={tap.play}>
              Play again
            </Button>
            <Button variant="quiet" disabled={!!pending} onClick={tap.skip}>
              Skip
            </Button>
          </div>
        </>
      ) : (
        !taps.ask.length && (
          <p className="hone-is-you__shift" role="status">
            Nothing left to check
          </p>
        )
      )}
      {(question || now.said) && <Said tap={tap} online={online} />}
      {!!taps.answered.length && (
        <RowList
          label="Your answers"
          cells={{ fact: true, action: true }}
          className="hone-is-you__answers"
        >
          {taps.answered.map((one) => (
            <ListRow
              key={one.shift}
              name={answeredShift(one)}
              fact={words[one.answer]}
              action={
                <Button
                  aria-label={`Take back ${words[one.answer]}, ${answeredShift(one)}`}
                  disabled={!online}
                  working={
                    pending?.shift === one.shift && pending.answer === null
                  }
                  onClick={() =>
                    void tap.press({ shift: one.shift, answer: null })
                  }
                >
                  Take back
                </Button>
              }
            />
          ))}
        </RowList>
      )}
    </section>
  );
}
