import { useRef } from "react";
import { useRosterDenial } from "../office-roster";
import type { Search } from "../router";
import { useWrite } from "../use-write";
import { scopedSearch } from "../workspace";
import styles from "./schedule.css?url";

export function ScheduleStyles() {
  return <link rel="stylesheet" href={styles} precedence="office-schedule" />;
}

export function gamePage(value?: string) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 1
    ? String(number)
    : undefined;
}

/** Restore only this list's filters. An empty season means the manager chose
 * All seasons, while a missing season lets the server choose its current one. */
export function gameSearch(values: Search, guild: string): Search {
  return scopedSearch(values, guild, {
    team: values.team || undefined,
    season: values.season,
    range: values.range === "past" ? "past" : undefined,
    page: gamePage(values.page),
    q: values.q?.trim() || undefined,
    goalie: values.goalie === "none" ? "none" : undefined,
  });
}

/** Keep an editor from sending a second change while the first is outstanding.
 * An access refusal retires the stale record as well as refreshing the grants. */
export function useScheduleWrite(
  guild: string,
  csrf: string,
  resource: string,
) {
  const write = useWrite(guild, csrf, "team");
  const denied = useRosterDenial(guild, resource);
  const sending = useRef(false);
  const mutate: typeof write.mutate = (payload, options) => {
    if (sending.current) return;
    sending.current = true;
    write.mutate(payload, {
      ...options,
      onError: (error, ...rest) => {
        denied(error);
        options?.onError?.(error, ...rest);
      },
      onSettled: (...args) => {
        sending.current = false;
        options?.onSettled?.(...args);
      },
    });
  };
  return { ...write, mutate };
}
