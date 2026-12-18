import { useEffect, useRef, useState } from "react";
import type { BudgetQuote } from "../../../../src/team/coaching/budget";
import { stagingMicros } from "../../../../src/team/coaching/staging";
import { post } from "../../../client";
import { stamp } from "../../../team/format";
import { uploadVideo } from "../upload";
import { type Desk, failure, path, readOptions } from "./api";
import { feedsFor } from "./media";
import {
  available,
  type Draft,
  gameTitle,
  initial,
  type Offer,
  prepare,
  type Target,
} from "./model";
import { type Item, type Outcome, quoteAll, runApproved } from "./payment";

type Review = { id: string; target: Target; draft: Draft };
const fresh = (target: Target, desk: Desk): Review => ({
  target,
  id: crypto.randomUUID(),
  draft: initial(target, desk.options),
});

export function useOrder(desk: Desk, targets: Target[]) {
  const { data, options, guild, lock, refresh } = desk;
  const { team, csrf } = data;
  const [reviews, set] = useState(() => targets.map((t) => fresh(t, desk)));
  const [offers, show] = useState<Offer[]>([]);
  const [progress, report] = useState<number>();
  const [stage, stageAs] = useState<"quote" | "run">();
  const [error, fail] = useState<Error>();
  const [outcomes, results] = useState<Outcome[]>([]);
  const cache = useRef(new WeakMap<File, { id: string; seconds: number }>());
  const pending = useRef<AbortController | null>(null);
  const perIngest = options.budget.perIngestMicros ?? 0;
  const transfer = reviews
    .flatMap((r) => r.draft.sources)
    .reduce(
      (sum, { file }) =>
        sum +
        (cache.current.has(file) ? 0 : stagingMicros(file.size, perIngest)),
      0,
    );
  useEffect(
    () => () => {
      if (pending.current) {
        pending.current.abort();
        lock(false);
      }
    },
    [lock],
  );
  function edit(changes: Partial<Draft>, only?: Review) {
    if (pending.current || offers.length) return;
    fail(undefined);
    results([]);
    set(
      reviews.map((r) =>
        only && r !== only
          ? r
          : {
              ...r,
              id: crypto.randomUUID(),
              draft: { ...r.draft, ...changes },
            },
      ),
    );
  }
  async function item(
    { id, target, draft }: Review,
    signal: AbortSignal,
  ): Promise<Item> {
    const { request, seconds, blocks } = prepare(
      draft,
      target,
      data.practice.roster,
      options,
      data.now,
    );
    const feeds = await feedsFor(
      draft.sources,
      seconds,
      blocks,
      cache.current,
      signal,
      (file, progress) =>
        uploadVideo({
          guild,
          team,
          csrf,
          level: request.level,
          ceiling: stagingMicros(file.size, perIngest),
          file,
          signal,
          progress,
        }),
      report,
    );
    const game = target.game;
    const title = game
      ? gameTitle(game)
      : `${draft.home.trim()} vs ${draft.away.trim()}`;
    const date = game?.startsAt ?? request.fixture?.startsAt;
    return {
      title: date ? `${title} · ${stamp(date)} PT` : title,
      request: { ...request, id, feeds },
    };
  }
  function begin(action: "quote" | "run") {
    const controller = new AbortController();
    pending.current = controller;
    stageAs(action);
    lock(true);
    fail(undefined);
    results([]);
    return controller.signal;
  }
  function finish() {
    pending.current = null;
    stageAs(undefined);
    lock(false);
    report(undefined);
  }

  // Transfer and analysis require separate approval. Requoting an uploaded file never transfers it again.
  async function quote() {
    if (desk.busy || pending.current || offers.length || !available(options))
      return;
    const signal = begin("quote");
    try {
      const items = [];
      for (const r of reviews) items.push(await item(r, signal));
      report(undefined);
      const checked = await quoteAll(options, items, (request) => {
        signal.throwIfAborted();
        return post<BudgetQuote>(
          path,
          guild,
          csrf,
          { team, action: "quote", request },
          signal,
        );
      });
      if (!signal.aborted) show(checked);
    } catch (e) {
      if (!signal.aborted)
        fail(failure(e, "Couldn’t check the cost. Try again."));
    } finally {
      finish();
      if (transfer > 0 && !signal.aborted) refresh();
    }
  }
  async function run() {
    if (desk.busy || pending.current || !offers.some((o) => !o.quote.duplicate))
      return;
    const signal = begin("run");
    try {
      const current =
        offers.length > 1 ? await readOptions(guild, team, signal) : options;
      const response = await runApproved(current, offers, (payment) => {
        signal.throwIfAborted();
        return post<BudgetQuote>(path, guild, csrf, payment);
      });
      if (signal.aborted) return;
      results(response.outcomes);
      if (response.error)
        fail(
          failure(
            response.error,
            "Check analysis history before trying again.",
          ),
        );
      else {
        cache.current = new WeakMap();
        set(targets.map((t) => fresh(t, desk)));
      }
    } catch (e) {
      if (!signal.aborted)
        fail(failure(e, "Couldn’t confirm the cost. Check analysis history."));
    } finally {
      show([]);
      finish();
      refresh();
    }
  }
  return {
    reviews,
    transfer,
    edit,
    quote,
    run,
    offers,
    error,
    outcomes,
    stage,
    progress,
    close: () => {
      if (!pending.current) show([]);
    },
    cancel: () => {
      if (stage === "quote") pending.current?.abort();
    },
  };
}
