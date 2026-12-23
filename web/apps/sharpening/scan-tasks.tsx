import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useDeferredValue,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Button, Plate } from "../../../packages/ui/src";
import { clock } from "../../../src/core/game-clock";
import { playerHollow } from "../../../src/hollows";
import type { Profile } from "../../../src/profiles";
import {
  ApiError,
  directoryQuery,
  type EventRoster,
  type LabelDetails,
  profileQuery,
} from "../../client";
import type { WorkTarget } from "../../sharpening";
import { Task } from "../../shell/side";
import { Failure, Field, Form, formData, Pending, toast } from "../../ui";
import { useWrite } from "../../use-write";
import { inches } from "./bench/art";
import { Fault } from "./bench/state";
import { finishedWork } from "./jobs";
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
      className="grind-scan-task"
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

/** What stands under a name: when the pair is due or was done, else the team. */
function about(profile: Profile, roster?: EventRoster) {
  if (roster) {
    const done = finishedWork(roster).find(
      ({ player }) => player === profile.discord_id,
    );
    if (done)
      return `${done.sharpened ? "Done" : "Not sharpened"} ${clock(done.at, roster.timeZone)}`;
  }
  return profile.team?.name || profile.team_name || profile.discord_name;
}

/** The directory, asked while somebody types. A row is one press. */
export function FindTask({
  title,
  guild,
  roster,
  strip,
  refused,
  busy = false,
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
  onPick: (profile: Profile) => void;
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
  const list = ready && q ? (found.data?.profiles ?? []) : [];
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
    <Task title={title} onClose={onClose} busy={busy} footer={strip}>
      <search
        className="grind-find"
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
              value === q &&
              only &&
              list.length === 1 &&
              (found.data?.total ?? 1) === 1
            ) {
              if (!busy) onPick(only);
            } else setCommitted(value);
          }}
        >
          <Search aria-hidden />
          <input
            type="search"
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              setCommitted(undefined);
            }}
            aria-label="Name, number or team"
            placeholder="Name, number or team"
            autoComplete="off"
            enterKeyHint="search"
            maxLength={100}
          />
        </form>
        {q && found.isPending && <Pending />}
        {found.error && (
          <Failure error={found.error} retry={() => void found.refetch()} />
        )}
        {ready && q && found.data && !list.length && (
          <p className="grind-find__none" role="status">
            No players found
          </p>
        )}
        <ul>
          {list.map((person) => {
            const name = person.person.name || person.discord_name;
            const twin = list.some(
              (other) =>
                other !== person &&
                (other.person.name || other.discord_name) === name,
            );
            const hollow = playerHollow(person);
            return (
              <li key={person.discord_id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onPick(person)}
                >
                  <Plate number={person.person.number} />
                  <span>
                    <strong>{name}</strong>
                    <small>
                      {twin ? person.discord_name : about(person, roster)}
                    </small>
                  </span>
                  {hollow && <em>{inches(hollow)}</em>}
                </button>
                {refused?.player === person.discord_id && (
                  <p role="alert">{refused.said}</p>
                )}
              </li>
            );
          })}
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
  const write = useWrite(guild, csrf, true);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<{ player: string; said: string }>();
  const [changed, setChanged] = useState(false);
  async function assign({ discord_id: profileId }: Profile) {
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
      busy={busy || changed}
      refused={refused}
      strip={
        changed && (
          <Fault
            said="This label’s assignment changed."
            fix={<Button onClick={() => void onRefresh()}>Refresh</Button>}
          />
        )
      }
      onPick={(profile) => void assign(profile)}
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
  onNext,
}: {
  player: string;
  guild: string;
  target: WorkTarget;
  roster?: EventRoster;
  error: Error | null;
  retry: () => void;
  onDenied: () => void;
  onClose: () => void;
  onSaved: (sharpened: boolean, name: string, undo?: () => void) => void;
  onNext?: () => void;
}) {
  const client = useQueryClient();
  const event = target.kind === "event" ? roster : undefined;
  const csrf = useWorkProfile(guild, player, event).profile.data?.csrf ?? "";
  const write = useWrite(guild, csrf, true, "always");
  return (
    <PairWork
      player={player}
      event={event}
      stop={
        error
          ? { said: "Not loaded", fix: { label: "Retry", run: retry } }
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
      onDone={(_, said, name, completedAt) =>
        onSaved(
          said === "sharpened",
          name,
          event && completedAt
            ? () =>
                // Not `mutate`: its callbacks are dropped with this pane.
                void write
                  .mutateAsync({
                    action: "profile-undo",
                    profileId: player,
                    sessionId: event.id,
                    completedAt,
                  })
                  .catch((error: Error) => toast(error.message, "error"))
            : undefined,
        )
      }
    />
  );
}
