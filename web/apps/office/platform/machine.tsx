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
import { length } from "../../../../src/core/game-clock";
import type { MachineNow } from "../../../../src/team/coaching/places/machine";
import type { StopWord } from "../../../../src/team/coaching/places/report";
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
};
/** How a game ended, where it did not simply finish. A failed safety check stands in the list below. */
const ENDED: Record<string, string> = {
  busy: "gave way",
  program: "the program failed",
  stopped: "stopped",
  stuck: "ended early again",
  silent: "cut off",
};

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
          {failures.map(({ at, what }) => (
            <ListRow
              key={`${at} ${what}`}
              item={`${at} ${what}`}
              className="list-row--wrap"
              name={FAILED[what]}
              meta={lately(at)}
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
