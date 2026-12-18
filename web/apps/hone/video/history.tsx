import { Link, useSearch } from "@tanstack/react-router";
import { useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  Empty,
  ListRow,
  RowList,
} from "../../../../packages/ui/src";
import type { VideoJob } from "../../../../src/team/coaching/video-api";
import { post } from "../../../client";
import { plural, stamp } from "../../../team/format";
import { scopedSearch } from "../../../workspace";
import { clock } from "../data";
import { type Desk, failure, path } from "./api";
import { money } from "./costs";
import { Relay } from "./relay";

import { levels, outcome } from "./status";

export const inProgress = (job: VideoJob) =>
  job.state === "running" || job.state === "reserved";

function Summary({ job }: { job: VideoJob }) {
  const cost =
    job.paidMicros !== null
      ? money(job.paidMicros)
      : job.heldMicros
        ? `${money(job.heldMicros)} held`
        : null;
  return (
    <>
      <span>{stamp(job.startsAt)} PT</span>
      <span>{[levels[job.level], cost].filter(Boolean).join(" · ")}</span>
      {job.coverage && (
        <span>
          {clock(job.coverage.seconds)} sampled · {plural(job.clips, "clip")} ·{" "}
          {plural(job.seen, "observation")}
        </span>
      )}
      {job.error && <span className="hv-issue">{job.error}</span>}
    </>
  );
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
  const [selected, select] = useState<{ id: string; title: string }>();
  const [error, fail] = useState<Error>();
  const sending = useRef(false);
  const corrections = data.corrections ?? [];
  const seen = new Set(
    data.evidence?.team.flatMap((f) => f.games.map((g) => g.id)),
  );
  const scouts = new Set(
    data.evidence?.scouts.flatMap((s) =>
      s.findings.flatMap((f) => f.games.map((g) => g.id)),
    ),
  );
  function open(job: VideoJob) {
    const game = job.gameId ?? job.id;
    if (job.state !== "complete" || !(job.gameId ? seen : scouts).has(game))
      return;
    return (
      <Link
        to="/apps/gameday/team/$view"
        params={{ view: "hone" }}
        search={scopedSearch(search, guild, {
          team: data.team,
          section: job.gameId ? "team" : "scouting",
          game,
        })}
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
  function button(id: string, title: string) {
    return (
      <Button
        variant="quiet"
        disabled={busy}
        onClick={() => {
          fail(undefined);
          select({ id, title });
        }}
      >
        Withdraw
      </Button>
    );
  }
  return (
    <>
      {!!corrections.length && (
        <section className="hv-stack">
          <h2>Reported mismatches</h2>
          <RowList label="Reported mismatches" cells={{ action: true }}>
            {corrections.map((c) => (
              <ListRow
                key={JSON.stringify([c.job, c.id])}
                name={`${c.player} · #${c.number}`}
                meta={stamp(c.at)}
                action={button(
                  c.job,
                  [jobs.find((j) => j.id === c.job)?.title, stamp(c.at)]
                    .filter(Boolean)
                    .join(" · "),
                )}
              />
            ))}
          </RowList>
        </section>
      )}
      <section className="hv-stack">
        <h2>Analysis history</h2>
        {jobs.length ? (
          <RowList
            label="Analysis history"
            cells={{ action: true, badge: true }}
          >
            {jobs.map((j) => (
              <ListRow
                key={j.id}
                name={j.title}
                open={open(j)}
                className="hv-job"
                meta={<Summary job={j} />}
                badge={outcome(j.state, <Relay />)}
                action={
                  j.state === "complete"
                    ? button(j.id, [j.title, stamp(j.startsAt)].join(" · "))
                    : undefined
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
          title="Withdraw this review?"
          confirm="Withdraw"
          tone="danger"
          busy={busy}
          onClose={() => select(undefined)}
          onConfirm={withdraw}
          error={error}
        >
          <p>{selected.title}</p>
          <p>
            This removes the game’s video findings for everyone. Official
            results stay.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
