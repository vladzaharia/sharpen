import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useDeferredValue,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button, Plate, SearchField } from "../../../packages/ui/src";
import { WALK_IN } from "../../../src/copy";
import { clock } from "../../../src/core/game-clock";
import { playerHollow } from "../../../src/hollows";
import type { Profile } from "../../../src/profiles";
import { reservationArrival } from "../../../src/session-state";
import {
  ApiError,
  directoryQuery,
  type EventRoster,
  type LabelDetails,
  profileQuery,
} from "../../client";
import type { WorkTarget } from "../../sharpening";
import type { SideProps } from "../../shell/area";
import { Task } from "../../shell/side";
import { Failure, Field, Form, formData, Pending, toast } from "../../ui";
import { useWrite } from "../../use-write";
import { Alert } from "./alert";
import { inches } from "./bench/art";
import { keptFor } from "./bench-view";
import { draftFor, finishedWork, takeBack, waitingOf } from "./jobs";
import { PairWork } from "./pair";
import { useWorkProfile } from "./player-query";
import { changedMeanwhile, parseCode } from "./scan-code";

export function CodeTask({
  said,
  onSaid,
  onChange,
  onCode,
  onClose,
}: {
  said: string;
  onSaid: (message: string) => void;
  onChange: () => void;
  onCode: (code: string) => Promise<void>;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const form = useId();
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    field.current?.focus();
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (said) field.current?.select();
  }, [said]);
  return (
    <Task
      title="Enter code"
      onClose={onClose}
      className="grind-scan__task"
      footer={
        <Button
          type="submit"
          form={form}
          variant="primary"
          size="big"
          wide
          disabled={busy}
        >
          Look up
        </Button>
      }
    >
      <Form
        id={form}
        onSubmit={(event) => {
          formData(event);
          if (busy) return;
          try {
            parseCode(value, location.origin);
          } catch (error) {
            onSaid((error as Error).message);
            field.current?.select();
            return;
          }
          onChange();
          setBusy(true);
          void onCode(value).finally(() => live.current && setBusy(false));
        }}
      >
        <Field label="Label code or URL" error={said}>
          <input
            ref={field}
            name="code"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              onChange();
            }}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            enterKeyHint="search"
          />
        </Field>
      </Form>
    </Task>
  );
}

type Row = {
  id: string;
  name: string;
  number: string;
  line: string;
  letter?: "C" | "A";
  hollow?: string | null;
};

/** When a player of this session comes, as the bench says it, or when the pair was done. */
function timeOf(player: string, roster?: EventRoster) {
  if (!roster) return;
  const done = finishedWork(roster).find((item) => item.player === player);
  if (done)
    return `${done.sharpened ? "done" : "not sharpened"} ${clock(done.at / 1000, roster.timeZone)}`;
  const booked = roster.reservations.find(({ user_id }) => user_id === player);
  return (
    booked &&
    clock(
      reservationArrival(roster.startsAt, booked, roster.slotMinutes),
      roster.timeZone,
    )
  );
}
const said = (...parts: (string | false | null | undefined)[]) => {
  const line = parts.filter(Boolean).join(", ");
  return line.charAt(0).toUpperCase() + line.slice(1);
};
/** Everybody of the session, those still waiting first. */
function sessionRows(roster?: EventRoster): Row[] {
  if (!roster) return [];
  const people = [
    ...roster.reservations,
    ...roster.walkIns,
    ...roster.walkups,
  ].map(({ user_id, name, number, hollow_id, letter }) => ({
    id: user_id,
    name,
    number: number ?? "",
    letter,
    line: said(timeOf(user_id, roster) ?? WALK_IN),
    hollow: hollow_id,
  }));
  const place = ({ id }: Row) =>
    (roster.order.indexOf(id) + 1 || Number.MAX_SAFE_INTEGER) as number;
  return people
    .filter(({ id }, at) => people.findIndex((p) => p.id === id) === at)
    .sort((a, b) => place(a) - place(b));
}
function profileRow(person: Profile, list: Profile[], roster?: EventRoster) {
  const name = person.name;
  const twin = list.some((other) => other !== person && other.name === name);
  return {
    id: person.discord_id,
    name,
    number: person.person.number,
    line: said(
      person.team?.name || person.team_name || (twin && "No team"),
      timeOf(person.discord_id, roster) ??
        ((twin || !(person.team?.name || person.team_name)) &&
          person.discord_name),
    ),
    hollow: playerHollow(person),
  };
}

/** What "Find player" at the side needs from the scanner of the bench that draws it. */
export const Finding = createContext<{
  guild: string;
  roster?: EventRoster;
  pick: (player: string) => void;
} | null>(null);

export function FindBeside({ onClose }: SideProps) {
  const finding = useContext(Finding);
  if (!finding) return null;
  return (
    <FindTask
      title="Find player"
      guild={finding.guild}
      roster={finding.roster}
      // Search words are nothing to discard.
      unsaved={false}
      onPick={finding.pick}
      onClose={onClose}
    />
  );
}

/** The directory, asked while somebody types. A row is one press. */
export function FindTask({
  title,
  guild,
  roster,
  strip,
  refused,
  busy = false,
  locked = busy,
  unsaved,
  onPick,
  onClose,
}: {
  title: string;
  guild: string;
  roster?: EventRoster;
  strip?: ReactNode;
  /** Said under the one it is about. */
  refused?: { player: string; said: string };
  busy?: boolean;
  /** Nobody can be picked, and the task can still be closed. */
  locked?: boolean;
  unsaved?: boolean;
  onPick: (player: string) => void;
  onClose: () => void;
}) {
  const [input, setInput] = useState("");
  const [committed, setCommitted] = useState<string>();
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.querySelector("input")?.focus();
  }, []);
  const deferred = useDeferredValue(input.trim());
  const q = committed ?? deferred;
  const found = useQuery({
    ...directoryQuery(guild, q),
    enabled: Boolean(guild && q),
  });
  const ready = q === input.trim() && !found.error;
  const hits = found.data?.profiles ?? [];
  const list: Row[] = !input.trim()
    ? sessionRows(roster)
    : ready
      ? hits.map((person) => profileRow(person, hits, roster))
      : [];
  function arrows(event: KeyboardEvent) {
    if (
      event.nativeEvent.isComposing ||
      !["ArrowDown", "ArrowUp"].includes(event.key)
    )
      return;
    const stops = Array.from(
      box.current?.querySelectorAll<HTMLElement>("input, li > button") ?? [],
    );
    const at = stops.indexOf(document.activeElement as HTMLElement);
    if (at < 0 || stops.length < 2) return;
    event.preventDefault();
    stops[
      (at + (event.key === "ArrowDown" ? 1 : -1) + stops.length) % stops.length
    ]?.focus();
  }
  return (
    <Task
      unsaved={unsaved}
      title={title}
      onClose={onClose}
      busy={busy}
      footer={strip}
      className={strip ? "grind-scan__task--changed" : undefined}
    >
      <search
        className="grind-scan__find"
        ref={box}
        onKeyDown={arrows}
        aria-label={title}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const value = input.trim();
            const [only] = list;
            if (
              value &&
              value === q &&
              only &&
              list.length === 1 &&
              (found.data?.total ?? 1) === 1
            ) {
              if (!locked) onPick(only.id);
            } else setCommitted(value);
          }}
        >
          <SearchField
            hideLabel
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              setCommitted(undefined);
            }}
            label="Name, number or team"
            placeholder="Name, number or team"
            autoComplete="off"
            enterKeyHint="search"
            maxLength={100}
          />
        </form>
        {q && found.isPending && !found.isPaused && <Pending />}
        {(found.error || (!found.data && found.isPaused)) && (
          <Failure
            error={new Error("Couldn’t load players")}
            retry={() => void found.refetch()}
          />
        )}
        {ready && q && found.data && !list.length && (
          <p className="grind-scan__none" role="status">
            No players match
          </p>
        )}
        <ul>
          {list.map(({ id, name, number, letter, line, hollow }) => (
            <li key={id}>
              <button
                type="button"
                disabled={locked}
                onClick={() => onPick(id)}
              >
                <Plate number={number} name={name} letter={letter} />
                <span>
                  <strong>{name}</strong>
                  <small>{line}</small>
                </span>
                {hollow && <em>{inches(hollow)}</em>}
              </button>
              {refused?.player === id && (
                <p role="alert">
                  <CircleAlert aria-hidden />
                  {refused.said}
                </p>
              )}
            </li>
          ))}
        </ul>
      </search>
    </Task>
  );
}

/** Gives the label in hand to a player, then goes on to that pair. */
export function AssignTask({
  guild,
  label: { label, revision, csrf },
  roster,
  onAssigned,
  onRefresh,
  onClose,
}: {
  guild: string;
  label: LabelDetails;
  roster?: EventRoster;
  onAssigned: (player: string) => void;
  onRefresh: () => Promise<void>;
  onClose: () => void;
}) {
  const write = useWrite(guild, csrf, true, "always");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<{ player: string; said: string }>();
  const [changed, setChanged] = useState(false);
  async function assign(profileId: string) {
    if (busy || changed) return;
    setBusy(true);
    setRefused(undefined);
    try {
      await write.mutateAsync({
        action: "label-assign",
        code: label.code,
        profileId,
        label: label.label,
        expectedProfileId: label.profile_id,
        expectedLabelRevision: revision,
      });
      toast("Label assigned.");
      onAssigned(profileId);
    } catch (error) {
      setBusy(false);
      const said = (error as Error).message;
      if (changedMeanwhile(said, error instanceof ApiError ? error.status : 0))
        setChanged(true);
      else setRefused({ player: profileId, said });
    }
  }
  return (
    <FindTask
      title="Assign label"
      guild={guild}
      roster={roster}
      busy={busy}
      locked={busy || changed}
      refused={refused}
      strip={
        changed && (
          <div className="grind-scan__changed">
            <Alert>
              <CircleAlert aria-hidden />
              This label’s assignment changed.
            </Alert>
            <Button
              variant="primary"
              size="big"
              wide
              onClick={() => void onRefresh()}
            >
              Refresh
            </Button>
          </div>
        )
      }
      onPick={(player) => void assign(player)}
      onClose={onClose}
    />
  );
}

/** The pair a label belongs to, over the camera or the bench. */
export function ScanReview({
  player,
  guild,
  target,
  roster,
  error,
  retry,
  onDenied,
  onClose,
  onSaved,
  onUndoFailed,
  onNext,
  late,
}: {
  player: string;
  guild: string;
  target: WorkTarget;
  roster?: EventRoster;
  error: Error | null;
  retry: () => void;
  onDenied: () => void;
  onClose: () => void;
  onSaved: (
    sharpened: boolean,
    name: string,
    undo?: () => void,
    cut?: string,
  ) => void;
  /** An Undo pressed after this closed did not go through. A lost one can be sent `again`. */
  onUndoFailed: (error: Error, booked: boolean, again?: () => void) => void;
  onNext?: () => void;
  /** Opens on the correction. */
  late?: boolean;
}) {
  const client = useQueryClient();
  const event = target.kind === "event" ? roster : undefined;
  const csrf = useWorkProfile(guild, player, event).profile.data?.csrf ?? "";
  const write = useWrite(guild, csrf, true, "always");
  // What is set on the pair is the bench's too, both ways.
  const kept = keptFor(`${guild}:${event?.id ?? ""}`);
  useSyncExternalStore(kept.watch, kept.edition);
  const booked = (event && waitingOf(event, player)?.hollow_id) || "";
  return (
    <PairWork
      player={player}
      event={event}
      late={late}
      {...(event && {
        draft: draftFor(kept.drafts.get(player), booked).draft,
        tries: kept.attempts,
        keep: (draft) => {
          kept.drafts.set(player, { ...draft, booked });
          kept.redraw();
        },
      })}
      stop={
        error
          ? {
              said: "Couldn’t load this pair",
              fix: { label: "Try again", run: retry },
            }
          : undefined
      }
      onDenied={() => {
        onDenied();
        void client.invalidateQueries({
          queryKey: profileQuery(guild).queryKey,
        });
      }}
      onClose={onClose}
      onNext={onNext}
      onDone={(outcome, said, name, completedAt, cut) => {
        if (outcome !== "corrected") {
          kept.drafts.delete(player);
          kept.redraw();
        }
        onSaved(
          said === "sharpened",
          name,
          event && completedAt
            ? () =>
                takeBack(
                  // Not `mutate`: its callbacks are dropped with this pane.
                  (body) => write.mutateAsync(body),
                  {
                    action: "profile-undo",
                    profileId: player,
                    sessionId: event.id,
                    completedAt,
                  },
                  (error, again) => onUndoFailed(error, !!booked, again),
                )
            : undefined,
          cut,
        );
      }}
    />
  );
}
