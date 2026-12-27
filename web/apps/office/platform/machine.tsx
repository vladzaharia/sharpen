import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  Badge,
  ConfirmDialog,
  ListRow,
  Panel,
  RowList,
  Segmented,
  toast,
} from "../../../../packages/ui/src";
import { length } from "../../../../src/core/game-clock";
import type { MachineNow } from "../../../../src/team/coaching/places/machine";
import type { StopWord } from "../../../../src/team/coaching/places/report";
import { get, post } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { Sign } from "../../../shell/sign";
import { EmptyPage } from "../states";
import { inside, lately } from "./days";
import { Screen } from "./parts";

type Read = { csrf: string; machine: MachineNow | null };

/** The courier asks every few seconds: three missed asks and it is not there. */
const gone = 90_000;
/** Free gigabytes under which no game is taken. */
const room = 22;

const WORDS: { value: StopWord; label: string }[] = [
  { value: "all", label: "All" },
  { value: "games", label: "Games only" },
  { value: "none", label: "Nothing" },
];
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
  walls: "Film walls did not hold",
  film: "Film could not be deleted",
  away: "No word for 12 hours",
  lease: "A game ended early: a restart or a copied key",
};
/** How a game ended, where it did not simply finish. */
const ENDED: Record<string, string> = {
  walls: "walls did not hold",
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
    return { line: "Taking no games: walls did not hold", failed: true };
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
  const [asked, setAsked] = useState(false);
  const write = useMutation({
    mutationFn: (word: StopWord) =>
      post<{ saved: true }>("/api/platform/film", "", csrf, { word }),
    onSuccess: async (_, word) => {
      await client.invalidateQueries({ queryKey: ["platform", "film"] });
      setAsked(false);
      toast(
        `Work set to ${WORDS.find(({ value }) => value === word)?.label}`,
        "success",
        "platform:film",
      );
    },
    onError: (error) => toast(error.message, "error", "platform:film"),
  });
  const word = write.isPending ? write.variables : machine.word;
  const { line, failed } = now(machine);
  const last = machine.last?.report?.last;
  const lastFailed = last?.ended === "walls" || last?.ended === "program";
  const failures = machine.failures.slice(-5).reverse();
  return (
    <>
      <Panel>
        <Segmented
          label="Work"
          options={WORDS}
          value={word}
          disabled={write.isPending}
          onValueChange={(next) => {
            if (next === machine.word) return;
            if (next === "none" && machine.reading) setAsked(true);
            else write.mutate(next as StopWord);
          }}
        />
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
      {asked && (
        <ConfirmDialog
          title="Stop all film work?"
          confirm="Stop"
          tone="danger"
          busy={write.isPending}
          error={write.error}
          onConfirm={() => write.mutate("none")}
          onClose={() => setAsked(false)}
        >
          <p>The game goes on elsewhere.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
