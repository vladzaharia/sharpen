import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { Button, InFlight, Refusal } from "../../packages/ui/src";
import { buttonClass } from "../../packages/ui/src/buttons";
import { counted, SAVE } from "../../src/copy";
import { ApiError, embedded } from "../client";
import { signInUrl } from "../workspace";
import css from "./save-bar.css?url";
import { Styles } from "./styles";

/** One value as it was saved and as it was typed. */
export type Diff = {
  id: string;
  /** The field it belongs to. */
  field: string;
  label: string;
  was: string;
  now: string;
};

const status = (error: Error) =>
  error instanceof ApiError ? error.status : undefined;
export const outOfDate = (error: Error) =>
  status(error) === 403 && error.message === "This page is out of date.";

/** What a refused save says. The typed values stay in the form in every case. */
function refusal(error: Error) {
  if (status(error) === 401)
    return embedded
      ? "Session expired"
      : "Session expired. Your changes are still here.";
  if (outOfDate(error)) return "This page is out of date.";
  if (status(error) === 429) {
    const wait = (error as ApiError).retryAfter ?? 0;
    const minutes = Math.max(1, Math.ceil(wait / 60_000));
    return `Not saved. Too many tries. Wait ${minutes === 1 ? "a minute" : `${minutes} minutes`}.`;
  }
  const code = status(error);
  if (code !== undefined && code >= 400 && code < 500)
    return `Not saved. ${error.message}`;
  return "Not saved. Your changes are still here.";
}

export function Changes({ diffs, most }: { diffs: Diff[]; most?: number }) {
  const shown = diffs.slice(0, most);
  return (
    <ul className="shell-save-bar__changes">
      <Styles href={css} />
      {shown.map(({ id, label, was, now }) => (
        <li key={id}>
          <span>{label}</span> <s>{was}</s> <b>{now}</b>
        </li>
      ))}
      {shown.length < diffs.length && (
        <li>{diffs.length - shown.length} more</li>
      )}
    </ul>
  );
}

/** What was typed and can no longer be saved, by name and value. */
export function Lost({ diffs }: { diffs: Diff[] }) {
  if (!diffs.length) return null;
  return (
    <section className="shell-save-bar__lost" aria-label="Not saved">
      <Styles href={css} />
      <p>Not saved</p>
      <dl>
        {diffs.map(({ id, label, now }) => (
          <div key={id}>
            <dt>{label}</dt>
            <dd>{now}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Told to the shell when a save has its answer: the tab bar may come back. */
export const SAVE_ANSWERED = "sharpen:save-answered";

/** Command or Control with S saves the form, unless a dialog is open. */
export function useSaveShortcut(form: string, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const save = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== "s" ||
        !(event.metaKey || event.ctrlKey) ||
        event.shiftKey ||
        event.altKey
      )
        return;
      event.preventDefault();
      if (!document.querySelector('[role="dialog"], [role="alertdialog"]'))
        document
          .querySelector<HTMLFormElement>(`form[id="${form}"]`)
          ?.requestSubmit();
    };
    window.addEventListener("keydown", save);
    return () => window.removeEventListener("keydown", save);
  }, [enabled, form]);
}

/** The closest ancestor that scrolls, whose scroll padding has to clear the bar. */
function paneOf(node: HTMLElement) {
  for (let at = node.parentElement; at; at = at.parentElement)
    if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  return document.documentElement;
}

/** Stands while something is typed and not saved. It says what, and what came of saving it. */
export function SaveBar({
  diffs,
  form,
  busy,
  stale,
  failure,
  reset,
  refresh,
  onDiscard,
  counts,
}: {
  diffs: Diff[];
  form: string;
  busy: boolean;
  stale: boolean;
  failure?: Error | null;
  reset: () => void;
  /** Reads again what the form was filled from. */
  refresh: () => Promise<unknown>;
  /** Say how many changes wait instead of listing them: for long values. */
  counts?: boolean;
  onDiscard: () => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const expired = !!failure && status(failure) === 401;
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current && !busy) document.dispatchEvent(new Event(SAVE_ANSWERED));
    sent.current = busy;
  }, [busy]);
  // A save that takes the bar away with it has its answer too.
  useEffect(
    () => () => {
      document.dispatchEvent(new Event(SAVE_ANSWERED));
    },
    [],
  );
  // What is focused below the bar scrolls clear of it.
  useLayoutEffect(() => {
    const node = bar.current;
    if (!node) return;
    let pane: HTMLElement | undefined;
    // Which ancestor scrolls depends on the width, so it is looked up on each change of size.
    const size = new ResizeObserver(() => {
      const next = paneOf(node);
      if (next !== pane) pane?.style.removeProperty("--stuck");
      pane = next;
      pane.style.setProperty("--stuck", `${node.offsetHeight}px`);
    });
    size.observe(node);
    return () => {
      size.disconnect();
      pane?.style.removeProperty("--stuck");
    };
  }, []);
  // Signed in again in the other tab: the page reads afresh and the changes stand.
  useEffect(() => {
    if (!expired || embedded) return;
    const back = () => void refresh().then(reset);
    window.addEventListener("focus", back, { once: true });
    return () => window.removeEventListener("focus", back);
  }, [expired, refresh, reset]);
  const save: ReactNode =
    failure && (outOfDate(failure) || (expired && embedded)) ? (
      <Button variant="primary" onClick={() => location.reload()}>
        Reload
      </Button>
    ) : expired ? (
      <a
        className={buttonClass({ variant: "primary" })}
        href={signInUrl(location.pathname + location.search)}
        target="_blank"
        rel="noreferrer"
      >
        Sign in
      </a>
    ) : (
      <Button
        variant="primary"
        type="submit"
        form={form}
        aria-busy={busy}
        aria-disabled={busy || undefined}
        disabled={stale}
      >
        {busy && (
          <InFlight>
            <span className="sr-only">Saving</span>
          </InFlight>
        )}
        {failure ? "Try again" : SAVE}
      </Button>
    );
  return (
    <section
      ref={bar}
      className="shell-save-bar"
      aria-label="Changes not saved"
      data-counts={counts || undefined}
    >
      <Styles href={css} />
      {failure && <Refusal>{refusal(failure)}</Refusal>}
      <div className="shell-save-bar__what">
        <Changes diffs={diffs} most={3} />
        <span className="shell-save-bar__count">
          {counted(diffs.length, "change")}
        </span>
      </div>
      <div className="shell-save-bar__do">
        <Button disabled={busy} onClick={onDiscard}>
          Discard
        </Button>
        {save}
      </div>
    </section>
  );
}
