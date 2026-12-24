import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { CircleAlert } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { Button, InFlight } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { counted } from "../../../src/copy";
import { ApiError, embedded, workspaceKey } from "../../client";
import { signInUrl, useWorkspace } from "../../workspace";
import type { Diff } from "./form-kept";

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
    <ul className="office-form__changes">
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
    <section className="office-settings__lost" aria-label="Not saved">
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

/** Stands while something is typed and not saved. It says what, and what came of saving it. */
export function SaveBar({
  diffs,
  form,
  busy,
  stale,
  failure,
  reset,
  onDiscard,
}: {
  diffs: Diff[];
  form: string;
  busy: boolean;
  stale: boolean;
  failure?: Error | null;
  reset: () => void;
  onDiscard: () => void;
}) {
  const { guild } = useWorkspace();
  const client = useQueryClient();
  const { pathname, searchStr } = useLocation();
  const bar = useRef<HTMLDivElement>(null);
  const expired = !!failure && status(failure) === 401;
  // What is focused below the bar scrolls clear of it.
  useLayoutEffect(() => {
    const node = bar.current;
    if (!node) return;
    const root = document.documentElement;
    const size = new ResizeObserver(() =>
      root.style.setProperty("--stuck", `${node.offsetHeight}px`),
    );
    size.observe(node);
    return () => {
      size.disconnect();
      root.style.removeProperty("--stuck");
    };
  }, []);
  // Signed in again in the other tab: the page reads afresh and the changes stand.
  useEffect(() => {
    if (!expired || embedded) return;
    const back = () =>
      void client
        .invalidateQueries({ queryKey: workspaceKey(guild) })
        .then(reset);
    window.addEventListener("focus", back, { once: true });
    return () => window.removeEventListener("focus", back);
  }, [expired, client, guild, reset]);
  const save: ReactNode =
    failure && (outOfDate(failure) || (expired && embedded)) ? (
      <Button variant="primary" onClick={() => location.reload()}>
        Reload
      </Button>
    ) : expired ? (
      <a
        className={buttonClass({ variant: "primary" })}
        href={signInUrl(pathname + searchStr)}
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
        {failure ? "Try again" : "Save"}
      </Button>
    );
  return (
    <section
      ref={bar}
      className="office-form__save"
      aria-label="Changes not saved"
      data-refused={failure ? "" : undefined}
      data-night={failure ? "" : undefined}
    >
      {failure && (
        <p className="office-form__save-refused" role="alert">
          <CircleAlert aria-hidden />
          <span>{refusal(failure)}</span>
        </p>
      )}
      <div className="office-form__save-what">
        <Changes diffs={diffs} most={3} />
        <span className="office-form__save-count">
          {counted(diffs.length, "change")}
        </span>
      </div>
      <div className="office-form__save-do">
        <Button disabled={busy} onClick={onDiscard}>
          Discard
        </Button>
        {save}
      </div>
    </section>
  );
}
