import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { useId, useState } from "react";
import {
  Badge,
  ConfirmDialog,
  Form,
  ListRow,
  Panel,
  RowList,
  Segmented,
  toast,
} from "../../../../packages/ui/src";
import { FILM_WORK } from "../../../../src/copy";
import {
  dayLabel,
  daysAway,
  gameDateTime,
  length,
  weekdayOf,
} from "../../../../src/core/game-clock";
import type {
  Learned,
  MachineNow,
  Part,
} from "../../../../src/team/coaching/places/machine";
import type { StopWord } from "../../../../src/team/coaching/places/report";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import { ApiError, get, post } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { Changes, SaveBar, useSaveShortcut } from "../../../shell/save-bar";
import saveBar from "../../../shell/save-bar.css?url";
import { Sign } from "../../../shell/sign";
import { Styles } from "../../../shell/styles";
import { inside, lately } from "./days";
import { Screen } from "./parts";
import { SavedFilm, useSavedFilm } from "./saved-film";

type Read = { csrf: string; machine: MachineNow | null };

/** The courier asks every few seconds: three missed asks and it is not there. */
const gone = 90_000;
/** Free gigabytes under which no game is taken. */
const room = 22;

const WORDS = (Object.keys(FILM_WORK) as StopWord[]).map((value) => ({
  value,
  label: FILM_WORK[value],
}));
const BUSY: Record<string, string> = {
  house: "Busy with something else",
  memory: "Low on memory",
  disk: "Low on space",
  heat: "Too warm",
  test: "Running a test",
};
const FAILED: Record<
  NonNullable<MachineNow["failures"]>[number]["what"],
  string
> = {
  walls: "Safety check failed",
  film: "Film could not be deleted",
  away: "No word for 12 hours",
  lease: "A game ended early. If the machine didn’t restart, make a new key",
  short: "Film jobs keep ending early",
  port: "Another program was in the way",
  learning: "No teaching for 7 days",
};
/** How a game ended, where it did not simply finish. A failed safety check stands in the list below. */
const ENDED: Record<string, string> = {
  busy: "gave way",
  program: "the program failed",
  stopped: "stopped",
  stuck: "ended early again",
  silent: "cut off",
};

const PART: Record<Part, string> = { numbers: "Numbers", puck: "Puck" };
type Exception = Learned["exceptions"][number];
const BAR: Record<
  NonNullable<Extract<Exception, { what: "failed" }>["bar"]>,
  string
> = {
  answered: "too few answered",
  sure: "not sure enough",
  offRoster: "off the roster",
  agree: "agrees too little",
  open: "too much left open",
};

/** Nothing for a word this page does not know: the store may be newer than the page. */
function exception(one: Exception) {
  switch (one.what) {
    case "games":
      // This line speaks of the exam's games only.
      if (one.side && one.side !== "exam") return;
      return `Nothing to do: ${one.needed} more ${one.needed === 1 ? "game" : "games"} needed for the exam`;
    case "heads":
      return `${count(one.missing)} game ${one.missing === 1 ? "record" : "records"} can’t be read`;
    case "failed":
      return [`${PART[one.part]}: exam failed`, one.bar && BAR[one.bar]]
        .filter(Boolean)
        .join(", ");
  }
}

export const exceptionLines = (all: Exception[]) =>
  all.flatMap((one) => exception(one) ?? []);

const WHY: Record<NonNullable<Learned["why"]>, string> = {
  no_film: "Nothing to read",
  no_time: "No time left",
  resting: "Films failed three times",
};

/** "Last night" only when it is; an older one by its day. */
function nightName(until: number) {
  const now = Date.now();
  if (until > now) return "Tonight";
  if (now - until < 24 * 60 * 60_000) return "Last night";
  // A night is named by the day it began on.
  const began = (until - 12 * 60 * 60_000) / 1000;
  return daysAway(began, now / 1000, DEFAULT_TIMEZONE) > -7
    ? `${weekdayOf(gameDateTime(began))} night`
    : dayLabel(began, now / 1000);
}

const count = (value: number) => value.toLocaleString("en-US");
/** "6 films read, numbers 1,500 of 1,500 steps, gave way twice". */
function night({ films, gaveWay, teaching }: NonNullable<Learned["night"]>) {
  const times = ["once", "twice"][gaveWay - 1] ?? `${count(gaveWay)} times`;
  const line = [
    films > 0 && `${count(films)} ${films === 1 ? "film" : "films"} read`,
    ...teaching.map(
      ({ part, done, of }) =>
        `${PART[part].toLowerCase()} ${count(done)} of ${count(of)} steps`,
    ),
    gaveWay > 0 && `gave way ${times}`,
  ]
    .filter(Boolean)
    .join(", ");
  return line ? line[0]?.toUpperCase() + line.slice(1) : "Nothing done";
}

const since = (at: number) => inside(lately(at));

/** What is so now, and whether that is a failure. */
function now({ reading, word, last, tooOld }: MachineNow) {
  if (reading) return { line: `Reading a game since ${since(reading)}` };
  if (!last) return { line: "No word yet" };
  if (Date.now() - last.at > gone)
    return { line: `No word since ${since(last.at)}` };
  const why = last.report?.why ?? "none";
  if (word === "none") return { line: "Stopped" };
  if (why === "stopped") return { line: "Stopped on the machine" };
  if (why === "walls") return { line: "Taking no games: safety check failed" };
  if (why === "unclean" || last.report?.left)
    return { line: "Taking no games: film not deleted", failed: true };
  if (why === "port")
    return {
      line: "Taking no games: another program is in the way",
      failed: true,
    };
  if (tooOld) return { line: "Taking no games" };
  if (BUSY[why]) return { line: BUSY[why] };
  if (last.state === "spare") return { line: "Learning" };
  return { line: last.state === "free" ? "Free" : "Busy" };
}

/** What is wrong with the room or the program; nothing when both are right. */
function wrong({ last, tooOld }: MachineNow) {
  const disk = last?.report?.disk;
  return [
    tooOld && "The machine needs the new program",
    disk !== undefined &&
      disk < room &&
      // The line above may already say what the number is of.
      `${last?.report?.why === "disk" ? "" : "Low on space: "}${disk} GB free`,
  ]
    .filter(Boolean)
    .join(", ");
}

export function MachinePage() {
  const query = useQuery({
    queryKey: ["platform", "film"],
    queryFn: ({ signal }) => get<Read>("/api/platform/film", { signal }),
    refetchOnWindowFocus: "always",
    refetchInterval: 15_000,
  });
  return (
    <Screen title="Film" sign={<Sign of="film" />}>
      <PrivateRead query={query} what="film">
        {({ machine, csrf }) =>
          machine ? <Machine machine={machine} csrf={csrf} /> : <NoMachine />
        }
      </PrivateRead>
    </Screen>
  );
}

function NoMachine() {
  const saved = useSavedFilm();
  return (
    <RowList label="Film" cells={{ action: saved.isError }}>
      <ListRow item="now" name="No film machine" />
      <SavedFilm query={saved} />
    </RowList>
  );
}

function Machine({ machine, csrf }: { machine: MachineNow; csrf: string }) {
  const client = useQueryClient();
  const form = useId();
  const saved = useSavedFilm();
  // Not under the film's key: saving the word waits for what is read there.
  const learned = useQuery({
    queryKey: ["platform", "learning"],
    queryFn: ({ signal }) =>
      get<{ learned: Learned | null }>("/api/platform/film/learning", {
        signal,
      }),
    refetchInterval: 60_000,
  }).data?.learned;
  // What is chosen and not saved, and the saved word it was chosen over.
  const [draft, setDraft] = useState<{ word: StopWord; from: StopWord }>();
  const [asked, setAsked] = useState(false);
  const read = ["platform", "film"];
  const refresh = () => client.invalidateQueries({ queryKey: read });
  const write = useMutation({
    mutationFn: (change: { word: StopWord; seen: StopWord }) =>
      post<{ saved: true }>("/api/platform/film", "", csrf, change),
    onSuccess: async () => {
      await refresh();
      void client.invalidateQueries({ queryKey: ["platform", "audit"] });
      setDraft(undefined);
      toast("Film saved", "success", "platform:film");
    },
    onError: async (error) => {
      if (!(error instanceof ApiError) || error.status !== 409) return;
      toast(error.message, "error", "platform:film");
      setDraft(undefined);
      write.reset();
      await refresh();
    },
  });
  // Another operator changed the word: what was chosen over the old one goes.
  if (draft && !write.isPending && draft.from !== machine.word)
    setDraft(undefined);
  const word = draft?.word ?? machine.word;
  const save = () => {
    if (draft) write.mutate({ word: draft.word, seen: draft.from });
  };
  const dirty = word !== machine.word;
  const blocked = useBlocker({
    withResolver: true,
    disabled: !dirty || write.isPending,
    enableBeforeUnload: dirty && !write.isPending,
    shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname,
  });
  useSaveShortcut(form);
  const diffs = dirty
    ? [
        {
          id: "word",
          field: "word",
          label: "Work",
          was: FILM_WORK[machine.word],
          now: FILM_WORK[word],
        },
      ]
    : [];
  const discard = () => {
    write.reset();
    setDraft(undefined);
    toast("Changes discarded", "neutral", {
      scope: "platform:film",
      undo: () => setDraft(draft),
    });
  };
  const { line, failed } = now(machine);
  const last = machine.last?.report?.last;
  const failures = machine.failures.slice(-5).reverse();
  const untaught = failures.find(({ what }) => what === "learning");
  return (
    <>
      {/* Read with the page: a bar styled only once it shows changes size as it is measured. */}
      <Styles href={saveBar} />
      <Panel>
        <Form
          id={form}
          onSubmit={(event) => {
            event.preventDefault();
            if (!dirty || write.isPending) return;
            if (word === "none" && machine.reading) setAsked(true);
            else save();
          }}
        >
          <Segmented
            label="Work"
            options={WORDS}
            value={word}
            disabled={write.isPending}
            onValueChange={(next) => {
              write.reset();
              setDraft({ word: next as StopWord, from: machine.word });
            }}
          />
        </Form>
        <RowList label="Film" cells={{ badge: failed, action: saved.isError }}>
          <ListRow
            item="now"
            className="list-row--wrap"
            name={line}
            meta={wrong(machine)}
            badge={failed && <Badge tone="error">Failed</Badge>}
          />
          {last && (
            <ListRow
              item="last"
              className="list-row--wrap"
              name="Last game"
              meta={[
                `${length(last.film)} of film in ${length(last.took)}`,
                ENDED[last.ended],
              ]
                .filter(Boolean)
                .join(", ")}
            />
          )}
          {learned?.night && (
            <ListRow
              item="night"
              className="list-row--wrap"
              name={nightName(learned.night.until)}
              meta={night(learned.night)}
            />
          )}
          {exceptionLines(learned?.exceptions ?? []).map((line) => (
            <ListRow
              key={line}
              item={line}
              className="list-row--wrap"
              name={line}
            />
          ))}
          {failures.map(({ at, what }) => (
            <ListRow
              key={`${at} ${what}`}
              item={`${at} ${what}`}
              className="list-row--wrap"
              name={FAILED[what]}
              meta={[
                at === untaught?.at &&
                  what === "learning" &&
                  learned?.why &&
                  WHY[learned.why],
                lately(at),
              ]
                .filter(Boolean)
                .join(", ")}
            />
          ))}
          <SavedFilm query={saved} />
        </RowList>
      </Panel>
      {(dirty || write.isPending) && (
        <SaveBar
          diffs={diffs}
          form={form}
          busy={write.isPending}
          stale={false}
          failure={write.isPending ? undefined : write.error}
          reset={write.reset}
          refresh={refresh}
          onDiscard={discard}
        />
      )}
      {blocked.status === "blocked" && (
        <ConfirmDialog
          title="Discard changes?"
          tone="danger"
          confirm="Discard changes"
          cancel="Keep editing"
          onClose={blocked.reset}
          onConfirm={blocked.proceed}
        >
          <Changes diffs={diffs} />
        </ConfirmDialog>
      )}
      {asked && dirty && (
        <ConfirmDialog
          title="Stop the film machine?"
          confirm="Stop"
          tone="danger"
          onConfirm={() => {
            setAsked(false);
            save();
          }}
          onClose={() => setAsked(false)}
        />
      )}
    </>
  );
}
