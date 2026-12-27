import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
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
import { get, post } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { Changes, SaveBar } from "../../../shell/save-bar";
import saveBar from "../../../shell/save-bar.css?url";
import { Sign } from "../../../shell/sign";
import { Styles } from "../../../shell/styles";
import { EmptyPage } from "../states";
import { inside, lately } from "./days";
import { Screen } from "./parts";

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
  house: "other work",
  memory: "low memory",
  disk: "low disk",
  heat: "running hot",
  test: "a test",
};
const FAILED: Record<
  NonNullable<MachineNow["failures"]>[number]["what"],
  string
> = {
  walls: "Safety check failed",
  film: "Film could not be deleted",
  away: "No word for 12 hours",
  lease: "A game ended early: a restart or a copied key",
};
/** How a game ended, where it did not simply finish. */
const ENDED: Record<string, string> = {
  walls: "safety check failed",
  busy: "gave way",
  program: "the program failed",
  stopped: "stopped",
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
  if (why === "walls")
    return { line: "Taking no games: safety check failed", failed: true };
  if (why === "unclean" || last.report?.left)
    return { line: "Taking no games: film not deleted", failed: true };
  if (tooOld) return { line: "Taking no games" };
  if (BUSY[why]) return { line: `Busy with your own things: ${BUSY[why]}` };
  return { line: last.state === "free" ? "Free" : "Busy" };
}

/** What is wrong with the room or the program; nothing when both are right. */
function wrong({ last, tooOld }: MachineNow) {
  const disk = last?.report?.disk;
  return [
    tooOld && "The machine needs the new program",
    disk !== undefined && disk < room && `Too little room: ${disk} GB free`,
  ]
    .filter(Boolean)
    .join(" · ");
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
          machine ? (
            <Machine machine={machine} csrf={csrf} />
          ) : (
            <EmptyPage sign={<Sign of="film" />}>No film machine</EmptyPage>
          )
        }
      </PrivateRead>
    </Screen>
  );
}

function Machine({ machine, csrf }: { machine: MachineNow; csrf: string }) {
  const client = useQueryClient();
  const form = useId();
  // What is chosen and not saved; nothing means the saved word.
  const [chosen, setChosen] = useState<StopWord>();
  const [asked, setAsked] = useState(false);
  const read = ["platform", "film"];
  const refresh = () => client.invalidateQueries({ queryKey: read });
  const write = useMutation({
    mutationFn: (word: StopWord) =>
      post<{ saved: true }>("/api/platform/film", "", csrf, { word }),
    onSuccess: async () => {
      await refresh();
      void client.invalidateQueries({ queryKey: ["platform", "audit"] });
      setChosen(undefined);
      toast("Film saved", "success", "platform:film");
    },
  });
  const word = chosen ?? machine.word;
  const dirty = word !== machine.word;
  const blocked = useBlocker({
    withResolver: true,
    disabled: !dirty || write.isPending,
    enableBeforeUnload: dirty && !write.isPending,
    shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname,
  });
  useEffect(() => {
    const save = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== "s" ||
        !(event.metaKey || event.ctrlKey) ||
        event.shiftKey ||
        event.altKey
      )
        return;
      event.preventDefault();
      if (!document.querySelector('[role="dialog"], [role="alertdialog"]'))
        document
          .querySelector<HTMLFormElement>(`form[id="${form}"]`)
          ?.requestSubmit();
    };
    window.addEventListener("keydown", save);
    return () => window.removeEventListener("keydown", save);
  }, [form]);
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
    setChosen(undefined);
    toast("Changes discarded", "neutral", {
      scope: "platform:film",
      undo: () => setChosen(word),
    });
  };
  const { line, failed } = now(machine);
  const last = machine.last?.report?.last;
  const lastFailed = last?.ended === "walls" || last?.ended === "program";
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
            else write.mutate(word);
          }}
        >
          <Segmented
            label="Work"
            options={WORDS}
            value={word}
            disabled={write.isPending}
            onValueChange={(next) => {
              write.reset();
              setChosen(next as StopWord);
            }}
          />
        </Form>
        <RowList label="Film" cells={{ badge: failed || lastFailed }}>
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
                .join(" · ")}
              badge={lastFailed && <Badge tone="error">Failed</Badge>}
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
          title="Stop all film work?"
          confirm="Stop"
          tone="danger"
          onConfirm={() => {
            setAsked(false);
            write.mutate("none");
          }}
          onClose={() => setAsked(false)}
        />
      )}
    </>
  );
}
