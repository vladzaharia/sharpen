import { useContext, useEffect, useState } from "react";
import { Button, InFlight } from "../../../../packages/ui/src";
import { inSession } from "../../../../src/team/coaching/camera-clock";
import { AngleContext, ReadContext } from "../replay/context";
import { fixtureOf, rinkFor } from "../replay/paired";
import { alignFootage } from "./align";
import { captureTime } from "./capture-time";
import type { Game, Source } from "./model";

type Choice = { file: File; search?: number };
type Result = {
  file: File;
  choice?: Choice;
  reel?: string;
  offset?: number;
  label?: string;
  done?: true;
};

export function useAlignment(
  game: Game,
  source: Source | undefined,
  seconds: number | undefined,
  sessionId?: string,
) {
  const angles = useContext(AngleContext);
  const load = useContext(ReadContext);
  const { startsAt, endsAt } = game;
  const length = endsAt - startsAt;
  const event = fixtureOf({ game: game.id, sessionId });
  const file = source?.file;
  const replay = rinkFor(angles?.replays, event, startsAt, length);
  const reel = replay?.id;
  const [choice, select] = useState<Choice>();
  const [result, save] = useState<Result>();
  const current = choice?.file === file ? choice : undefined;
  const edited = current && current.search === undefined;
  const available = !!load && !!reel && seconds !== undefined && seconds >= 9;
  const match =
    file &&
    result?.file === file &&
    result.choice === current &&
    result.reel === reel
      ? result
      : undefined;
  const pending = !!(file && seconds && !edited && !match?.done);
  useEffect(() => {
    if (!file || !seconds || edited) return;
    const controller = new AbortController();
    const { signal } = controller;
    const progress: Result = { file, choice: current, reel };
    let active = true;
    const timer = setTimeout(() => controller.abort(), 15000);
    async function find() {
      if (!file || !seconds) return;
      try {
        if (current?.search === undefined) {
          const date = await captureTime(file, signal);
          if (
            date !== undefined &&
            inSession(date - startsAt, seconds, length)
          ) {
            progress.offset = Math.round((date - startsAt) * 1000) / 1000;
            progress.label = "Recording time";
          }
        } else progress.offset = current.search;
        if (reel && load && available && active) {
          save({ ...progress });
          const offset = await alignFootage(
            file,
            seconds,
            progress.offset ?? 0,
            { id: reel, seconds: length },
            load,
            signal,
          );
          if (offset !== undefined && inSession(offset, seconds, length)) {
            progress.offset = offset;
            progress.label = "Matched to rink video";
          } else if (!progress.label) progress.label = "No clear match";
        }
      } catch {
        if (available && !progress.label) progress.label = "No clear match";
      } finally {
        clearTimeout(timer);
        if (active) save({ ...progress, done: true });
      }
    }
    void find();
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [file, seconds, current, edited, load, available, reel, startsAt, length]);

  const offset =
    match?.offset === undefined ? source?.offset : String(match.offset);
  return {
    offset,
    pending,
    manual: (next?: File) =>
      select(next && next === file ? { file: next } : undefined),
    controls: file && (available || match?.label) && (
      <div className="hv-line">
        {pending ? (
          <InFlight>Matching footage</InFlight>
        ) : (
          match?.label && <span role="status">{match.label}</span>
        )}
        {available && !pending && (
          <Button
            variant="quiet"
            disabled={
              !offset?.trim() || !inSession(Number(offset), seconds, length)
            }
            onClick={() => select({ file, search: Number(offset) })}
          >
            Match footage
          </Button>
        )}
      </div>
    ),
  };
}
