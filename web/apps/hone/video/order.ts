import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { VideoReview } from "../../../../src/team/coaching/video-api";
import { post, workspaceKey } from "../../../client";
import { stamp } from "../../../team/format";
import { uploadVideo } from "../upload";
import { type Desk, failure, path } from "./api";
import { feedsFor } from "./media";
import {
  available,
  type Draft,
  gameTitle,
  initial,
  prepare,
  type Target,
} from "./model";
import { type Analysis, type Item, preview, runApproved } from "./review";

type Review = { id: string; target: Target; draft: Draft };
const fresh = (target: Target, desk: Desk): Review => ({
  target,
  id: crypto.randomUUID(),
  draft: initial(target, desk.options, desk.data.practice.roster),
});

export function useOrder(desk: Desk, targets: Target[]) {
  const { data, options, guild, lock, refresh } = desk;
  const client = useQueryClient();
  const { team, csrf } = data;
  const [reviews, set] = useState(() => targets.map((t) => fresh(t, desk)));
  const [analysis, show] = useState<Analysis>();
  const [progress, report] = useState<number>();
  const [stage, stageAs] = useState<"check" | "run">();
  const [error, fail] = useState<Error>();
  const [outcomes, results] = useState<Awaited<ReturnType<typeof runApproved>>>(
    [],
  );
  const cache = useRef(new WeakMap<File, { id: string; seconds: number }>());
  const pending = useRef<AbortController | null>(null);
  const depth = targets[0]?.depth;
  // A different depth needs a new approval, but it's still the same game,
  // recording and uniforms. Uploaded scouting files belong to either depth.
  if (depth && reviews.length && reviews[0]?.draft.level !== depth) {
    set(
      reviews.map((r) => ({
        id: crypto.randomUUID(),
        target: { ...r.target, depth },
        draft: { ...r.draft, level: depth },
      })),
    );
    show(undefined);
    results([]);
    fail(undefined);
  }
  const transfer = reviews
    .flatMap((r) => r.draft.sources)
    .filter((s) => !cache.current.has(s.file));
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
    if (pending.current || analysis) return;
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
      name: title,
      title: date ? `${title} · ${stamp(date, Date.now() / 1000)} PT` : title,
      request: { ...request, id, feeds },
    };
  }
  function begin(action: "check" | "run") {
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

  async function check() {
    if (desk.busy || pending.current || analysis || !available(options)) return;
    const signal = begin("check");
    try {
      const items = [];
      for (const r of reviews) items.push(await item(r, signal));
      report(undefined);
      signal.throwIfAborted();
      const checked = await preview(options, items, (body) =>
        post<VideoReview>(path, guild, csrf, body, signal),
      );
      if (!signal.aborted) show(checked);
    } catch (e) {
      if (!signal.aborted)
        fail(failure(e, "Couldn’t check the video. Try again."));
    } finally {
      finish();
      if (transfer.length && !signal.aborted) refresh();
    }
  }
  async function run() {
    if (desk.busy || pending.current || !analysis) return;
    const signal = begin("run");
    try {
      const response = await runApproved(options, analysis, (body) =>
        post<VideoReview>(path, guild, csrf, body),
      );
      if (signal.aborted) return;
      results(response);
      cache.current = new WeakMap();
      set(targets.map((t) => fresh(t, desk)));
    } catch (e) {
      if (!signal.aborted)
        fail(failure(e, "Check analysis history before trying again."));
    } finally {
      show(undefined);
      finish();
      refresh();
      // Also without an answer: it may have been charged.
      void client.invalidateQueries({
        queryKey: [...workspaceKey(guild), "credits"],
      });
    }
  }
  return {
    reviews,
    transfer,
    edit,
    check,
    run,
    analysis,
    error,
    outcomes,
    stage,
    progress,
    close: () => {
      if (!pending.current) show(undefined);
    },
    cancel: () => {
      if (stage === "check") pending.current?.abort();
    },
  };
}
