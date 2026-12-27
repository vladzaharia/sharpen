import { Link, useSearch } from "@tanstack/react-router";
import { useRef, useState } from "react";
import {
  ConfirmDialog,
  Empty,
  ListRow,
  RowList,
} from "../../../../packages/ui/src";
import {
  printKey,
  printLabel,
} from "../../../../src/team/coaching/replay-print";
import type { VideoJob } from "../../../../src/team/coaching/video-api";
import { post } from "../../../client";
import { EmptyRowMenu } from "../../../list";
import { RowMenu, RowMenuItem } from "../../../row-menu";
import { when } from "../../../ui";
import { scopedSearch } from "../../../workspace";
import { rallyReview } from "../card";
import { clock } from "../data";
import { type Desk, failure, path } from "./api";
import { Relay } from "./relay";
import { levels, outcome } from "./status";

export const inProgress = (job: Pick<VideoJob, "state">) =>
  job.state === "running" || job.state === "reserved";

function Summary({ job }: { job: VideoJob }) {
  return (
    <>
      <span className="hv-job-info">
        <span>{when(job.startsAt)}</span>
        <span>{job.goalieCamera ? "Behind the net" : levels[job.level]}</span>
      </span>
      {job.replayOnly && <span>Replay only</span>}
      {job.coverage?.cut !== undefined && (
        <span>Film seen up to {clock(job.coverage.cut)}</span>
      )}
      {job.error && job.state !== "uncertain" && (
        <span className="hv-issue">{job.error}</span>
      )}
    </>
  );
}

/** Where an analysis is read, once it can be. */
export function placeOfJob(job: VideoJob, data: Desk["data"]) {
  if (job.replayOnly && data.replays?.some((r) => r.id === `game-${job.id}`))
    return { section: "replays" as const, game: `game-${job.id}` };
  if (job.state !== "complete") return;
  if (job.goalieCamera) {
    if (!job.gameId && !job.cameraSessionId) return;
    return {
      section: "camera" as const,
      ...(job.cameraSessionId
        ? { detail: job.cameraSessionId }
        : { game: job.gameId ?? undefined }),
    };
  }
  const game = job.gameId ?? job.id;
  const review = rallyReview(data, game, job.gameId === null);
  return review && { section: review.section, game };
}

export function History({ desk }: { desk: Desk }) {
  const {
    guild,
    data,
    options: { jobs },
    busy,
    lock,
    refresh,
  } = desk;
  const search = useSearch({ strict: false });
  const [selected, select] = useState<{
    id: string;
    title: string;
    replayOnly?: boolean;
  }>();
  const [error, fail] = useState<Error>();
  const sending = useRef(false);
  const corrections = data.corrections ?? [];
  function open(job: VideoJob) {
    const place = placeOfJob(job, data);
    if (!place) return;
    return (
      <Link
        to="/apps/gameday/team/$view"
        params={{ view: "hone" }}
        search={scopedSearch(search, guild, { team: data.team, ...place })}
      />
    );
  }
  async function withdraw() {
    if (busy || sending.current || !selected) return;
    sending.current = true;
    lock(true);
    fail(undefined);
    try {
      const reply = await post<{ ok: true }>(path, guild, data.csrf, {
        team: data.team,
        action: "withdraw",
        id: selected.id,
      });
      if (reply.ok !== true) throw new Error();
      select(undefined);
      refresh();
    } catch (e) {
      fail(
        failure(e, "Couldn’t withdraw this review. Check analysis history."),
      );
    } finally {
      lock(false);
      sending.current = false;
    }
  }
  function more(
    row: string,
    {
      id,
      title,
      replayOnly,
    }: { id: string; title: string; replayOnly?: boolean },
  ) {
    return (
      <RowMenu label={`More for ${row}`}>
        <RowMenuItem
          destructive
          disabled={busy}
          onClick={() => {
            fail(undefined);
            select({ id, title, replayOnly });
          }}
        >
          Withdraw
        </RowMenuItem>
      </RowMenu>
    );
  }
  return (
    <>
      {!!corrections.length && (
        <section className="hv-stack">
          <h2>Reported mismatches</h2>
          <RowList label="Reported mismatches" cells={{ last: true }}>
            {corrections.map((c) => {
              const name = `${c.player} · ${printLabel(printKey(c.number, c.color))}`;
              return (
                <ListRow
                  key={JSON.stringify([c.job, c.id])}
                  item={JSON.stringify([c.job, c.id])}
                  name={name}
                  meta={when(c.at)}
                  menu={more(name, {
                    id: c.job,
                    title: [jobs.find((j) => j.id === c.job)?.title, when(c.at)]
                      .filter(Boolean)
                      .join(" · "),
                  })}
                />
              );
            })}
          </RowList>
        </section>
      )}
      <section className="hv-stack hv-past">
        <h2>Analysis history</h2>
        {jobs.length ? (
          <RowList label="Analysis history" cells={{ badge: true, last: true }}>
            {jobs.map((j) => (
              <ListRow
                key={j.id}
                item={j.id}
                name={j.title}
                open={open(j)}
                className="hv-job"
                meta={<Summary job={j} />}
                badge={outcome(j, <Relay />)}
                menu={
                  j.state === "complete" || j.replayOnly ? (
                    more(j.title, {
                      id: j.id,
                      title: `${j.title} · ${when(j.startsAt)}`,
                      replayOnly: j.replayOnly,
                    })
                  ) : (
                    <EmptyRowMenu label={`More for ${j.title}`} />
                  )
                }
              />
            ))}
          </RowList>
        ) : (
          <Empty>No reviews yet.</Empty>
        )}
      </section>
      {selected && (
        <ConfirmDialog
          title={
            selected.replayOnly
              ? "Withdraw this replay?"
              : "Withdraw this review?"
          }
          confirm={selected.replayOnly ? "Withdraw replay" : "Withdraw review"}
          tone="danger"
          busy={busy}
          onClose={() => select(undefined)}
          onConfirm={withdraw}
          error={error}
        >
          <p>{selected.title}</p>
          <p>
            {selected.replayOnly
              ? "This removes the recording for everyone."
              : "This removes the replay and video findings for everyone. Official results stay."}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
