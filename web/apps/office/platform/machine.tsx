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
import {
  FILM_WORK,
  NETWORK_GAMES,
  NETWORK_MISSED,
  NETWORK_PART,
  NETWORK_RELEASED_FAILING,
  NETWORK_WORSE,
  NETWORKS_WORD,
} from "../../../../src/copy";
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
  NetworksNow,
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

// No `networks` from the version before: a page and a server of two releases meet during a deploy.
type Read = {
  csrf: string;
  machine: MachineNow | null;
  networks?: NetworksNow;
};

/** The courier asks every few seconds: three missed asks and it is not there. */
const gone = 90_000;
/** Free gigabytes under which no game is taken. */
const room = 22;

const WORDS = (Object.keys(FILM_WORK) as StopWord[]).map((value) => ({
  value,
  label: FILM_WORK[value],
}));
type NetworksWord = NetworksNow["word"];
const NETWORKS = (Object.keys(NETWORKS_WORD) as NetworksWord[]).map(
  (value) => ({ value, label: NETWORKS_WORD[value] }),
);
const BUSY: Record<string, string> = {
  house: "Busy with something else",
  memory: "Low on memory",
  disk: "Low on space",
  heat: "Too warm",
  test: "Running a test",
  update: "Updating",
};
const UPDATE: Record<
  NonNullable<NonNullable<NonNullable<MachineNow["last"]>["report"]>["update"]>,
  string
> = {
  walls: "Update failed its safety check",
  failed: "Update failed",
  foreign: "Update has a change that isn’t signed",
  late: "Couldn’t update for 2 days",
  late_walls:
    "Couldn’t update for 2 days, the last try failed its safety check",
  late_failed: "Couldn’t update for 2 days, the last try failed",
  late_foreign: "Couldn’t update for 2 days, a change isn’t signed",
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

type Exception = Learned["exceptions"][number];
type Bar = NonNullable<Extract<Exception, { what: "failed" }>["bar"]>;
const PART: Record<Part, string> = NETWORK_PART;
const WORSE: Record<Bar, string> = NETWORK_WORSE;
const MISSED: Record<Bar, string> = { ...WORSE, ...NETWORK_MISSED };
const SIDE: Record<Extract<Exception, { what: "games" }>["side"], string> =
  NETWORK_GAMES;

const games = (needed: number) =>
  `${count(needed)} more ${needed === 1 ? "game" : "games"} needed for`;

const nights = (many: number) =>
  `${count(many)} ${many === 1 ? "night" : "nights"}`;
const because = (line: string, why?: string | null) =>
  why ? `${line}, ${why}` : line;

/** Nothing for a word this page does not know: the store may be newer than the page. */
function exception(one: Exception) {
  switch (one.what) {
    case "games": {
      const side = SIDE[one.side];
      return side && `${PART[one.part]}: ${games(one.needed)} ${side}`;
    }
    case "heads":
      return `${count(one.missing)} game ${one.missing === 1 ? "record" : "records"} can’t be read`;
    case "long":
      return `${count(one.films)} ${one.films === 1 ? "film" : "films"} too long to read`;
    case "back":
      return because(`${PART[one.part]}: went back`, one.bar && WORSE[one.bar]);
    case "failed":
      return one.trial
        ? because(`${PART[one.part]}: trial failed`, one.bar && WORSE[one.bar])
        : because(`${PART[one.part]}: exam failed`, one.bar && MISSED[one.bar]);
    case "empty":
      return `${PART[one.part]}: nothing to start from`;
    case "form":
      return `${PART[one.part]}: no graphics form for ${nights(one.nights)}`;
    case "teaching":
    case "trial":
    case "watch":
      return `${PART[one.part]}: ${one.what} stuck for ${nights(one.nights)}`;
    case "broken":
      return `${PART[one.part]}: failing for ${nights(one.nights)}`;
    case "released":
      return `${PART[one.part]}: ${NETWORK_RELEASED_FAILING}`;
    case "uncounted":
      return `${PART.numbers}: not counted yet`;
  }
}

export const exceptionLines = (all: Exception[], why?: Learned["why"]) => [
  // Said on its own: nothing is read until it is updated, so it does not wait for the week without teaching.
  ...(why === "behind" ? [WHY.behind] : []),
  ...all.flatMap((one) => exception(one) ?? []),
];

/** How far the trial or the watch of a part is: "watch 3 of 5 games". */
export const besideLines = (all: Learned["beside"], part: Part) =>
  (all ?? [])
    .filter((one) => one.part === part)
    .map(({ stage, done, of, passed }) =>
      passed
        ? `${stage} passed`
        : `${stage} ${count(done)} of ${count(of)} games`,
    );

export const WHY: Record<NonNullable<Learned["why"]>, string> = {
  no_film: "Nothing to read",
  no_time: "No time left",
  resting: "Films failed three times",
  no_map: "Only films without a rink map",
  behind: "The machine runs an older version",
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
  const update = last?.report?.update;
  return [
    tooOld && "The machine needs the new program",
    update && UPDATE[update],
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
        {({ machine, networks, csrf }) => (
          <Film machine={machine} networks={networks} csrf={csrf} />
        )}
      </PrivateRead>
    </Screen>
  );
}

function Film({
  machine,
  networks,
  csrf,
}: {
  machine: MachineNow | null;
  networks?: NetworksNow;
  csrf: string;
}) {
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
  const [nets, setNets] = useState<{
    word: NetworksWord;
    from: NetworksWord;
  }>();
  const [asked, setAsked] = useState(false);
  const read = ["platform", "film"];
  const refresh = () => client.invalidateQueries({ queryKey: read });
  const clear = () => {
    setDraft(undefined);
    setNets(undefined);
  };
  const write = useMutation({
    mutationFn: async (change: {
      work?: { word: StopWord; seen: StopWord };
      networks?: { word: NetworksWord; seen: NetworksWord };
    }) => {
      if (change.work) await post("/api/platform/film", "", csrf, change.work);
      if (change.networks)
        await post("/api/platform/film/networks", "", csrf, change.networks);
    },
    onSuccess: async () => {
      await refresh();
      void client.invalidateQueries({ queryKey: ["platform", "audit"] });
      clear();
      toast("Film saved", "success", "platform:film");
    },
    onError: async (error) => {
      if (!(error instanceof ApiError) || error.status !== 409) return;
      toast(error.message, "error", "platform:film");
      clear();
      write.reset();
      await refresh();
    },
  });
  // Another operator changed a word: what was chosen over the old one goes.
  if (draft && !write.isPending && draft.from !== machine?.word)
    setDraft(undefined);
  if (nets && !write.isPending && nets.from !== networks?.word)
    setNets(undefined);
  const word = draft?.word ?? machine?.word;
  const netsWord = nets?.word ?? networks?.word;
  const workDirty = !!machine && word !== machine.word;
  const netsDirty = netsWord !== networks?.word;
  const save = () => {
    write.mutate({
      ...(workDirty &&
        draft && { work: { word: draft.word, seen: draft.from } }),
      ...(netsDirty &&
        nets && { networks: { word: nets.word, seen: nets.from } }),
    });
  };
  const dirty = workDirty || netsDirty;
  const blocked = useBlocker({
    withResolver: true,
    disabled: !dirty || write.isPending,
    enableBeforeUnload: dirty && !write.isPending,
    shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname,
  });
  useSaveShortcut(form);
  const diffs = [
    ...(machine && draft && workDirty
      ? [
          {
            id: "word",
            field: "word",
            label: "Work",
            was: FILM_WORK[machine.word],
            now: FILM_WORK[draft.word],
          },
        ]
      : []),
    ...(networks && netsWord && netsDirty
      ? [
          {
            id: "networks",
            field: "networks",
            label: "New networks",
            was: NETWORKS_WORD[networks.word],
            now: NETWORKS_WORD[netsWord],
          },
        ]
      : []),
  ];
  const discard = () => {
    write.reset();
    clear();
    toast("Changes discarded", "neutral", {
      scope: "platform:film",
      undo: () => {
        setDraft(draft);
        setNets(nets);
      },
    });
  };
  const state = machine && now(machine);
  const last = machine?.last?.report?.last;
  const failures = machine?.failures.slice(-5).reverse() ?? [];
  const untaught = failures.find(({ what }) => what === "learning");
  const exceptions = exceptionLines(learned?.exceptions ?? [], learned?.why);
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
            if (workDirty && word === "none" && machine?.reading)
              setAsked(true);
            else save();
          }}
        >
          <div className="platform-choices">
            {machine && (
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
            )}
            {networks && (
              <Segmented
                label="New networks"
                options={NETWORKS}
                value={netsWord ?? networks.word}
                disabled={write.isPending}
                onValueChange={(next) => {
                  write.reset();
                  setNets({ word: next as NetworksWord, from: networks.word });
                }}
              />
            )}
          </div>
        </Form>
        {networks && (
          <RowList label="Networks">
            {networks.parts.map(({ part, learned: taught, since: from }) => (
              <ListRow
                key={part}
                item={part}
                className="list-row--wrap"
                name={PART[part]}
                meta={[
                  taught ? "Learned" : "Released",
                  from && dayLabel(from / 1000, Date.now() / 1000),
                  ...besideLines(learned?.beside, part),
                ]
                  .filter(Boolean)
                  .join(", ")}
              />
            ))}
          </RowList>
        )}
        <RowList
          label="Film"
          cells={{ badge: !!state?.failed, action: saved.isError }}
        >
          {machine && state ? (
            <ListRow
              item="now"
              className="list-row--wrap"
              name={state.line}
              meta={wrong(machine)}
              badge={state.failed && <Badge tone="error">Failed</Badge>}
            />
          ) : (
            <ListRow item="now" name="No film machine" />
          )}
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
          {exceptions.map((line) => (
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
                  // Already a line of its own.
                  learned.why !== "behind" &&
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
