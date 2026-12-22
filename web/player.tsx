import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ArrowRight, ScanLine, UserRound, X } from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useDeferredValue,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import {
  cycles as cycleLabel,
  HOLLOW_CHANGE_NEEDS,
  HOLLOW_CHANGE_PASSES,
  WALK_IN,
} from "../src/copy";
import { clock } from "../src/core/game-clock";
import { hollowLabel, playerHollow } from "../src/hollows";
import type { Profile } from "../src/profiles";
import { reservationArrival } from "../src/session-state";
import { DEFAULT_SETTINGS } from "../src/settings";
import { bookedWork, bookingOutcome } from "../src/sharpening/work";
import { SelectedTours } from "./apps/sharpening/work-tours";
import { JerseyDisc } from "./brand";
import {
  ApiError,
  directoryQuery,
  type Hollow,
  type ProfileContext,
} from "./client";
import { ListRow, RowList } from "./list";
import { ScanFooter } from "./scan-result";
import { type ServerClock, serverNowMs } from "./server-clock";
import { sessionZone } from "./session-clock";
import {
  HollowConfirmation,
  WorkChoice,
  WorkControls,
  WorkFacts,
  WorkPane,
  WorkPlayer,
  WorkStyles,
  type WorkTarget,
} from "./sharpening";
import {
  Avatar,
  Button,
  Empty,
  Failure,
  formData,
  HollowSelect,
  HollowValue,
  IconButton,
  Notice,
  Pending,
  StatusBadge,
  toast,
  when,
} from "./ui";
import { useWrite } from "./use-write";
import { scopedSearch, useWorkspace } from "./workspace";

export function Identity({ profile }: { profile: Profile }) {
  const name = profile.person.name || profile.discord_name;
  return (
    <span className="identity">
      {profile.person.number ? (
        <JerseyDisc number={profile.person.number} />
      ) : (
        <Avatar
          name={name}
          src={
            profile.avatar
              ? `/avatars/${profile.discord_id}/${profile.avatar}.png`
              : undefined
          }
          size={32}
        />
      )}
      <span className="record-label">
        <strong>{name}</strong>
        <span className="team-name">
          {!profile.person.team_override && profile.team?.logo_emoji_id && (
            <img
              key={profile.team.logo_emoji_id}
              onError={(event) => {
                event.currentTarget.hidden = true;
              }}
              src={`/team-logos/${profile.team.logo_emoji_id}.png`}
              width="18"
              height="18"
              alt=""
            />
          )}
          {profile.team_name ||
            (profile.registered_at ? "No team" : "Unregistered")}
        </span>
      </span>
    </span>
  );
}

export function HollowReadout({
  profile,
  catalog,
}: {
  profile: Profile;
  catalog: Hollow[];
}) {
  return (
    <dl className="hollow-readout">
      <div>
        <dt>Hollow</dt>
        <dd>
          <HollowValue
            id={playerHollow(profile)}
            catalog={catalog}
            empty="Not set"
          />
        </dd>
      </div>
    </dl>
  );
}

export function PlayerPicker({
  guild,
  title = "Search for a player",
  onPick,
  focusOnMount = false,
}: {
  guild: string;
  title?: string;
  onPick: (profile: Profile) => void;
  focusOnMount?: boolean;
}) {
  const [input, setInput] = useState("");
  const [committed, setCommitted] = useState<string>();
  const picker = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focusOnMount) picker.current?.querySelector("input")?.focus();
  }, [focusOnMount]);
  const deferred = useDeferredValue(input.trim());
  const q = committed ?? deferred;
  const search = useQuery({
    ...directoryQuery(guild, q),
    enabled: Boolean(guild && q),
  });
  const ready = q === input.trim() && !search.error;
  const list = ready ? (search.data?.profiles ?? []) : [];
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = input.trim();
    if (
      value === q &&
      list.length === 1 &&
      (search.data?.total ?? 1) === 1 &&
      list[0]
    )
      onPick(list[0]);
    else setCommitted(value);
  }
  function selectWithKeys(event: KeyboardEvent) {
    if (
      event.nativeEvent.isComposing ||
      !["ArrowDown", "ArrowUp"].includes(event.key)
    )
      return;
    const focusable = Array.from(
      picker.current?.querySelectorAll<HTMLElement>(
        "input, .lookup-results button",
      ) ?? [],
    );
    const current = focusable.indexOf(document.activeElement as HTMLElement);
    if (current < 0 || focusable.length < 2) return;
    event.preventDefault();
    focusable[
      (current + (event.key === "ArrowDown" ? 1 : -1) + focusable.length) %
        focusable.length
    ]?.focus();
  }
  return (
    <search
      className="stack"
      ref={picker}
      onKeyDown={selectWithKeys}
      aria-label={title}
    >
      <form className="search-row search-row--clearable" onSubmit={submit}>
        <input
          type="search"
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            setCommitted(undefined);
          }}
          aria-label={title}
          placeholder="Name, jersey or team"
          enterKeyHint="search"
          maxLength={100}
        />
        {input && (
          <IconButton
            label="Clear search"
            variant="quiet"
            onClick={() => {
              setInput("");
              setCommitted(undefined);
              picker.current?.querySelector("input")?.focus();
            }}
          >
            <X size={17} aria-hidden />
          </IconButton>
        )}
      </form>
      {q && search.isPending && <Pending />}
      {search.error && (
        <Failure error={search.error} retry={() => void search.refetch()} />
      )}
      {ready &&
        search.data &&
        q &&
        (list.length ? (
          <div className="lookup-results">
            <WorkStyles />
            <RowList label="Players" cells={{ lead: true, last: true }}>
              {list.map((person) => {
                const name = person.person.name || person.discord_name;
                const similar = list.some(
                  (other) =>
                    other.discord_id !== person.discord_id &&
                    (other.person.name || other.discord_name) === name,
                );
                const ring = playerHollow(person);
                return (
                  <ListRow
                    key={person.discord_id}
                    open={
                      <button type="button" onClick={() => onPick(person)} />
                    }
                    lead={
                      person.person.number ? (
                        <JerseyDisc number={person.person.number} />
                      ) : (
                        <Avatar
                          name={name}
                          src={
                            person.avatar
                              ? `/avatars/${person.discord_id}/${person.avatar}.png`
                              : undefined
                          }
                          size={32}
                        />
                      )
                    }
                    name={
                      <>
                        {name}
                        {person.person.number && (
                          <span className="sr-only">
                            , jersey {person.person.number}
                          </span>
                        )}
                      </>
                    }
                    meta={[
                      similar &&
                        person.discord_name !== name &&
                        person.discord_name,
                      person.team_name ||
                        (person.registered_at ? "No team" : "Unregistered"),
                      ring && hollowLabel(ring),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                );
              })}
            </RowList>
          </div>
        ) : (
          <Empty>No matching players.</Empty>
        ))}
    </search>
  );
}

export function activeReservations(
  profile: Pick<Profile, "reservations">,
  rinkDay: Intl.DateTimeFormat,
  sample?: ServerClock,
) {
  const now = serverNowMs(sample) / 1000;
  return profile.reservations
    .filter(
      (booking) =>
        !booking.cancelled &&
        !booking.completed_at &&
        (booking.starts_at >= now ||
          rinkDay.format(booking.starts_at * 1000) ===
            rinkDay.format(now * 1000)),
    )
    .sort((a, b) => Math.abs(a.starts_at - now) - Math.abs(b.starts_at - now));
}

type WorkMode = "receipt" | "edit" | "correct";
type Lookup = { error: Error | null; retry: () => void };
type SessionEditor = {
  inline: boolean;
  qualifier?: string;
  filtered?: boolean;
  arrival?: number;
  next?: () => void;
  close: () => void;
  error?: Error | null;
  retry: () => void;
  setBusy: (busy: boolean) => void;
};
type Receipt = {
  description: string;
  completedAt: number;
  booked?: string;
  actual?: string;
  passes?: number | null;
  pairs?: number | null;
  usage: number | null;
  outcome: "sharpened" | "not-sharpened";
};

export function priorWork(
  profile: Pick<Profile, "reservations" | "history">,
  target: WorkTarget,
  zone: string,
  sample?: ServerClock,
): Receipt | undefined {
  if (target.kind === "event") {
    const recorded = profile.reservations.find(
      (r) => r.session_id === target.id && !r.cancelled && r.completed_at,
    );
    if (recorded?.completed_at) {
      const cut = bookingOutcome(recorded) === "sharpened";
      const work = bookedWork(recorded);
      return {
        description: recorded.description,
        completedAt: recorded.completed_at,
        booked: recorded.hollow_id,
        outcome: cut ? "sharpened" : "not-sharpened",
        actual: cut
          ? (recorded.actual_hollow_id ?? recorded.hollow_id)
          : undefined,
        passes: cut ? work.passes : undefined,
        pairs: cut ? work.pairs : undefined,
        usage: cut ? work.cycles : 0,
      };
    }
  }
  const rinkDay = new Intl.DateTimeFormat("en-US", { timeZone: zone });
  const today = rinkDay.format(serverNowMs(sample));
  const work = profile.history
    .filter((r) =>
      target.kind === "event"
        ? r.session_id === target.id
        : r.session_id.startsWith("manual:") &&
          rinkDay.format(r.created_at) === today,
    )
    .sort((a, b) => b.created_at - a.created_at)[0];
  if (work)
    return {
      description: work.description,
      completedAt: work.created_at,
      outcome: "sharpened",
      actual: work.hollow_id,
      passes: work.passes_per_blade ?? null,
      pairs: work.pairs ?? undefined,
      usage: work.cycles,
    };
}

export function SharpenForm({
  context,
  scanTarget,
  startWalkIn = false,
  onSaved,
  busyChange,
  layout,
  lookup,
  session,
  onNext,
  detail,
  onDone,
  receipt,
  mode,
  onMode,
}: {
  context: ProfileContext;
  scanTarget?: WorkTarget;
  startWalkIn?: boolean;
  onDone?: () => void;
  detail?: string;
  receipt?: Receipt;
  mode?: WorkMode;
  onMode?: (mode: WorkMode) => void;
  onSaved: (message: string) => void;
  busyChange?: (busy: boolean) => void;
  layout?: (form: ReactNode, actions: ReactNode, busy: boolean) => ReactNode;
  lookup?: Lookup;
  session?: SessionEditor;
  onNext?: () => void;
}) {
  const formId = useId();
  const scan = Boolean(scanTarget);
  const { hollows, guildId, csrf } = context;
  const [profile, setProfile] = useState(context.profile);
  const [source, setSource] = useState(context.profile);
  const [preferred, setPreferred] = useState(profile.preferred_hollow || "");
  const [current, setCurrent] = useState(profile.current_hollow || "");
  const rinkDay = new Intl.DateTimeFormat("en-US", {
    timeZone: context.timeZone ?? DEFAULT_SETTINGS.timeZone,
  });
  const active = activeReservations(
    profile,
    rinkDay,
    useWorkspace().serverClock,
  );
  const events = [
    ...active.map((b) => ({
      id: b.session_id,
      name: `${b.description} · ${when(b.starts_at, context.timeZone)}`,
    })),
    ...(context.events ?? [])
      .filter((e) => !active.some((b) => b.session_id === e.id))
      .map((e) => ({
        id: e.id,
        name: `${e.description} · ${when(e.startsAt, context.timeZone)}`,
      })),
  ];
  const [chosen, setChosen] = useState<WorkTarget>(
    !startWalkIn && active[0]
      ? { kind: "event", id: active[0].session_id }
      : { kind: "adhoc" },
  );
  const target = scanTarget ?? chosen;
  const correcting = mode === "correct";
  const latest = mode === "receipt" ? receipt : undefined;
  const [equipment, setEquipment] = useState(context.equipment);
  const [override, setOverride] = useState<string>();
  const [cycles, setCycles] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [saved, setSaved] = useState(false);
  const completeButton = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  useEffect(() => {
    // A resize can replace the button which opened the confirmation.
    // Restore it once the previous dialog's focus trap has been released.
    if (wasConfirming.current && !confirming && !saved)
      queueMicrotask(() => completeButton.current?.focus());
    wasConfirming.current = confirming;
  }, [confirming, saved]);
  const submitting = useRef(false);
  const write = useWrite(guildId, csrf, true);
  const booking =
    target.kind === "event"
      ? profile.reservations.find(
          (entry) =>
            entry.session_id === target.id &&
            !entry.cancelled &&
            (!entry.completed_at || correcting),
        )
      : undefined;
  const reversing = correcting && bookingOutcome(booking ?? {}) === "sharpened";
  const hollow = override ?? (booking?.hollow_id || preferred || "");
  const ring = equipment?.rings?.find((item) => item.id === hollow);
  const latestRing = context.equipment?.rings?.find(
    (item) => item.id === hollow,
  );
  const equipmentChanged =
    !reversing &&
    !latest &&
    (equipment?.epoch !== context.equipment?.epoch ||
      equipment?.id !== context.equipment?.id ||
      ring?.generation !== latestRing?.generation);
  const profileChanged =
    context.profile !== source &&
    (context.profile.current_hollow !== profile.current_hollow ||
      context.profile.preferred_hollow !== profile.preferred_hollow ||
      ((session || lookup) &&
        booking &&
        context.profile.reservations.some(
          (entry) =>
            entry.session_id === booking.session_id &&
            entry.slot === booking.slot &&
            (entry.hollow_id !== booking.hollow_id ||
              entry.hollow_change !== booking.hollow_change),
        )));
  const state = session ?? lookup;
  const conflict = equipmentChanged || profileChanged || Boolean(state?.error);
  // A lost response may follow a committed operation. Keep the exact request
  // body and this control's request ID until it is acknowledged or refused.
  const unconfirmed =
    write.isError &&
    !(write.error instanceof ApiError && write.error.status < 500);
  const locked = write.isPending || saved || conflict || unconfirmed;
  useEffect(() => {
    if (conflict) setConfirming(false);
  }, [conflict]);
  const baseline = current;
  const corrected = current !== (profile.current_hollow || "");
  const changed = Boolean(
    hollow && hollow !== (booking?.hollow_id || baseline),
  );
  const needsPasses =
    changed ||
    Boolean(
      booking && (corrected ? current !== hollow : booking.hollow_change),
    );
  const completeFields = Boolean(preferred && current);
  const canComplete = Boolean(booking) || (!session && completeFields);
  const minimumPasses = needsPasses ? HOLLOW_CHANGE_PASSES : 1;
  const defaultPasses = Math.max(
    minimumPasses,
    equipment?.cyclesPerBlade ?? DEFAULT_SETTINGS.cyclesPerBlade,
  );
  const passes = Number(cycles ?? defaultPasses);
  const validPasses =
    Number.isInteger(passes) && passes >= minimumPasses && passes <= 20;
  const dirty = corrected || preferred !== (profile.preferred_hollow || "");
  const profileFields = {
    currentHollow: current,
    preferredHollow: preferred,
    expectedCurrentHollow: profile.current_hollow,
    expectedPreferredHollow: profile.preferred_hollow,
  };

  function retryWrite() {
    if (!unconfirmed || state?.error) return;
    const body = write.variables;
    const hollowsOnly = "action" in body && body.action === "profile-hollows";
    const skipped = "pairs" in body && body.pairs === 0;
    void save(hollowsOnly, skipped, body);
  }
  async function save(onlyHollows = false, skipped = false, retry?: object) {
    if (submitting.current || (locked && !(unconfirmed && retry))) return;
    if (!onlyHollows && !skipped && !canComplete) return;
    if (onlyHollows && !completeFields) return;
    submitting.current = true;
    busyChange?.(true);
    try {
      if (onlyHollows) {
        const result = await write.mutateAsync(
          retry ?? {
            action: "profile-hollows",
            profileId: profile.discord_id,
            ...profileFields,
          },
        );
        if (result.profile) {
          setProfile(result.profile);
          setSource(context.profile);
        }
        toast("Hollows saved.");
      } else {
        await write.mutateAsync(
          retry ?? {
            action: booking ? "profile-complete" : "profile-sharpen",
            profileId: profile.discord_id,
            sessionId: booking?.session_id,
            slot: booking?.slot,
            expectedBookedHollow: booking?.hollow_id,
            expectedCompletedAt: booking
              ? (booking.completed_at ?? null)
              : undefined,
            eventId:
              target.kind === "event" && !booking ? target.id : undefined,
            hollow: skipped ? booking?.hollow_id : hollow,
            pairs: skipped ? 0 : undefined,
            correct: correcting || undefined,
            equipmentEpoch: equipment?.epoch,
            ringGeneration: skipped ? undefined : ring?.generation,
            cyclesPerBlade: skipped ? 0 : passes,
            hollowChangeConfirmed: changed,
            confirmProfileHollows: completeFields && !skipped,
            ...profileFields,
          },
        );
        setSaved(true);
        setConfirming(false);
        onSaved(
          skipped
            ? "Not sharpened."
            : booking
              ? "Reservation completed."
              : "Sharpening recorded.",
        );
      }
    } catch (error) {
      // Keep draft values and the operation ID for a retry.
      if (error instanceof ApiError && error.status < 500) state?.retry();
    } finally {
      submitting.current = false;
      busyChange?.(false);
    }
  }
  function editHollow(set: (value: string) => void, value: string) {
    set(value);
    setConfirming(false);
    write.reset();
  }
  const recordedAt = latest
    ? new Intl.DateTimeFormat("en-US", {
        timeZone: context.timeZone ?? DEFAULT_SETTINGS.timeZone,
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      }).format(latest.completedAt)
    : "";
  const notSharpened = booking && (!correcting || reversing) && (
    <Button
      variant={reversing ? "primary" : "quiet"}
      data-tour={scan && !correcting ? "grind-outcome" : undefined}
      disabled={locked}
      onClick={() => void save(false, true)}
    >
      Not sharpened
    </Button>
  );
  const complete = !reversing && (
    <Button
      ref={completeButton}
      data-tour={scan && !correcting ? "grind-complete" : undefined}
      variant="primary"
      type="submit"
      form={formId}
      disabled={!canComplete || !hollow || !validPasses || locked}
      aria-busy={write.isPending || undefined}
    >
      {booking ? "Complete reservation" : "Record sharpening"}
    </Button>
  );
  const resolving = latest ? (
    session ? (
      <Button
        variant="primary"
        onClick={session.next ?? session.close}
        disabled={write.isPending}
      >
        {session.next ? (
          <>
            {session.filtered ? "Next in results" : "Next player"}{" "}
            <ArrowRight size={18} aria-hidden />
          </>
        ) : (
          "Done"
        )}
      </Button>
    ) : onNext ? (
      <Button variant="primary" onClick={onNext}>
        <ScanLine size={18} aria-hidden /> Scan next
      </Button>
    ) : (
      <Button variant="primary" onClick={onDone}>
        Done
      </Button>
    )
  ) : reversing ? (
    notSharpened
  ) : (
    complete
  );
  const playerHollows = (
    <>
      <div
        className="form-grid scan-hollows"
        data-tour={scan && !booking && !latest ? "grind-preferred" : undefined}
        data-tour-control=".select-trigger"
      >
        <HollowSelect
          label="Preferred hollow"
          catalog={hollows}
          value={preferred}
          onChange={(value) => editHollow(setPreferred, value)}
          required={!booking && !latest}
          disabled={locked}
        />
        <HollowSelect
          label="Current hollow"
          catalog={hollows}
          value={current}
          onChange={(value) => editHollow(setCurrent, value)}
          required={!booking && !latest}
          disabled={locked}
        />
      </div>
      {dirty && (
        <Button
          className="inline-action"
          disabled={!completeFields || locked}
          onClick={() => void save(true)}
        >
          Save hollows
        </Button>
      )}
    </>
  );
  const player = {
    name: context.profile.person.name || context.profile.discord_name,
    number: context.profile.person.number,
  };
  const correct = latest?.booked && (
    <Button
      variant="quiet"
      disabled={locked}
      data-tour="grind-correct"
      onClick={() => onMode?.("correct")}
    >
      Correct outcome
    </Button>
  );
  const form = (
    <form
      id={formId}
      className="stack work-form"
      data-tour={scan && !latest && !correcting ? "grind-actual" : undefined}
      data-tour-control=".work-controls .select-trigger"
      data-tour-silent={scan ? "" : undefined}
      onSubmit={(event) => {
        formData(event);
        if (
          locked ||
          reversing ||
          !canComplete ||
          !hollow ||
          !validPasses ||
          latest
        )
          return;
        if (target.kind === "event" && !target.id) return;
        if (needsPasses) setConfirming(true);
        else void save();
      }}
    >
      <WorkStyles />
      {scan && (
        <SelectedTours
          event={target.kind === "event" ? target.id : undefined}
          player={profile.discord_id}
          completed={latest?.completedAt}
          slot={
            target.kind === "event"
              ? profile.reservations.find(
                  (row) => row.session_id === target.id && !row.cancelled,
                )?.slot
              : undefined
          }
          review={latest ? (latest.booked ? "booking" : "walk") : undefined}
          booked={!!booking}
          blocked={
            !context.operator ||
            !!onNext ||
            locked ||
            !!write.error ||
            correcting ||
            confirming
          }
          ready={canComplete}
          changed={needsPasses}
          canSave={canComplete && !!hollow && validPasses}
        />
      )}
      {state?.error && <Failure error={state.error} retry={state.retry} />}
      {(equipmentChanged || profileChanged) && !state?.error && (
        <div className="stack">
          <Notice tone="warning">
            {equipmentChanged
              ? "The equipment changed."
              : "Player hollows changed."}
          </Notice>
          <Button
            disabled={write.isPending || unconfirmed}
            onClick={() => {
              if (profileChanged) {
                setSource(context.profile);
                setProfile(context.profile);
                setCurrent(context.profile.current_hollow || "");
                setPreferred(context.profile.preferred_hollow || "");
              }
              setEquipment(context.equipment);
              setConfirming(false);
              write.reset();
            }}
          >
            {profileChanged ? "Use latest hollows" : "Use current ring"}
          </Button>
        </div>
      )}
      {unconfirmed && !state?.error && !confirming && (
        <Failure error={write.error} retry={retryWrite} />
      )}
      <fieldset
        disabled={locked}
        className="stack"
        data-tour={scan && !latest && !correcting ? "grind-passes" : undefined}
        data-tour-control=".pass-input"
      >
        {scan && booking && !reversing && (
          <dl
            className="work-hollow-pair"
            data-tour="grind-requested"
            data-tour-control="div:first-child"
          >
            <div>
              <dt>Booked</dt>
              <dd>{hollowLabel(booking.hollow_id).replace('"', "″")}</dd>
            </div>
            <div>
              <dt>Current hollow</dt>
              <dd>
                {current ? hollowLabel(current).replace('"', "″") : "Not set"}
              </dd>
            </div>
          </dl>
        )}
        {latest ? (
          <>
            <div className="work-context" role="status">
              <StatusBadge status={latest.outcome} />
              <span>{`Already recorded at ${recordedAt}`}</span>
            </div>
            <WorkFacts {...latest} walkIn={!latest.booked} />
            {target.kind === "adhoc" && (
              <Button onClick={() => onMode?.("edit")}>Sharpen again</Button>
            )}
            {!session && correct}
          </>
        ) : reversing ? (
          <>
            <WorkFacts {...receipt} usage={receipt?.usage ?? null} />
            <div className="work-context">
              <strong>After correction</strong>
              <span>{cycleLabel(0)}</span>
            </div>
          </>
        ) : (
          <>
            {!scan && (
              <WorkChoice
                target={chosen}
                events={events}
                onChange={(value) => {
                  setChosen(value);
                  setOverride(undefined);
                  setCycles(undefined);
                  write.reset();
                }}
              />
            )}
            {(!booking || !scan) && playerHollows}
            <WorkControls
              identify={session ? "compact" : scan}
              ring={conflict ? undefined : latestRing}
              ready={canComplete || !scan}
              catalog={hollows}
              hollow={hollow}
              busy={locked}
              onHollow={(value) => {
                editHollow(setOverride, value);
                if (
                  value !== (booking?.hollow_id || current) &&
                  passes > 0 &&
                  passes < HOLLOW_CHANGE_PASSES
                )
                  setCycles(String(HOLLOW_CHANGE_PASSES));
              }}
              minimum={minimumPasses}
              value={cycles ?? String(defaultPasses)}
              onPasses={(value) => {
                setCycles(value);
                setConfirming(false);
                write.reset();
              }}
            />
            {canComplete && !validPasses && (
              <Notice tone="warning">
                {needsPasses && passes < minimumPasses
                  ? HOLLOW_CHANGE_NEEDS
                  : `Enter ${minimumPasses}–20 passes per blade.`}
              </Notice>
            )}
          </>
        )}
        {scan && !reversing && (latest || booking) && (
          <details
            className="work-hollows"
            open={expanded}
            onToggle={(event) => setExpanded(event.currentTarget.open)}
          >
            <summary>Player hollows</summary>
            <div className="stack">{playerHollows}</div>
          </details>
        )}
        {write.error && !unconfirmed && !confirming && !conflict && (
          <Notice tone="error">{write.error.message}</Notice>
        )}
        {!latest && !layout && (
          <div className="scan-submit">
            {complete}
            {notSharpened}
          </div>
        )}
        {correcting && (
          <Button onClick={() => onMode?.("receipt")}>Back</Button>
        )}
      </fieldset>
      {confirming && !conflict && (
        <HollowConfirmation
          {...player}
          detail={detail ?? session?.qualifier}
          booked={booking?.hollow_id}
          actual={hollow}
          passes={passes}
          onConfirm={unconfirmed ? retryWrite : () => void save()}
          onClose={() => setConfirming(false)}
          busy={write.isPending}
          error={write.error}
        />
      )}
    </form>
  );
  if (!layout) return form;
  return layout(
    form,
    <>
      {resolving}
      {!latest && !reversing && notSharpened}
      {session && correct}
    </>,
    write.isPending,
  );
}

export function PlayerWorkSheet({
  context,
  target,
  eventName,
  onClose,
  onSaved,
  onNext,
  onFind,
  onOptions,
  lookup,
  session,
}: {
  context: ProfileContext;
  target: WorkTarget;
  eventName?: string;
  onClose: () => void;
  onSaved: (message: string, name: string) => void;
  /** Back to the camera for the next skate. */
  onNext?: () => void;
  onFind?: () => void;
  onOptions?: () => void;
  lookup?: Lookup;
  session?: SessionEditor;
}) {
  const search = useSearch({ strict: false });
  const { profile } = context;
  const receipt = priorWork(
    profile,
    target,
    context.timeZone ?? DEFAULT_SETTINGS.timeZone,
    useWorkspace().serverClock,
  );
  const [mode, setMode] = useState<WorkMode>(receipt ? "receipt" : "edit");
  const name = profile.person.name || profile.discord_name;
  const title = [
    profile.person.number && `Jersey ${profile.person.number}`,
    name,
    session?.qualifier,
  ]
    .filter(Boolean)
    .join(" · ");
  const booking =
    target.kind === "event"
      ? profile.reservations.find(
          (r) => r.session_id === target.id && !r.cancelled,
        )
      : undefined;
  const zone = context.timeZone ?? DEFAULT_SETTINGS.timeZone;
  const arrival =
    booking &&
    (session?.arrival ??
      reservationArrival(
        booking.session_starts_at ?? booking.starts_at,
        booking,
      ));
  const detail = [
    booking && arrival !== undefined
      ? `Slot ${booking.slot + 1} · ${clock(arrival, zone)} ${sessionZone(arrival, zone)}`
      : `${WALK_IN} · ${target.kind === "adhoc" ? "No session" : (eventName ?? receipt?.description ?? "Session")}`,
    !session && booking && booking.description,
    profile.team_name,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <SharpenForm
      context={context}
      scanTarget={target}
      detail={detail}
      onDone={onClose}
      mode={mode}
      receipt={receipt}
      onMode={setMode}
      onSaved={(message) => onSaved(message, name)}
      busyChange={session?.setBusy}
      onNext={onNext}
      lookup={lookup}
      session={session}
      layout={(form, actions, busy) => (
        <WorkPane
          inline={session?.inline ?? false}
          title={title}
          onClose={onClose}
          busy={busy}
          heading={
            mode === "receipt"
              ? (session && eventName) || "Work receipt"
              : mode === "correct"
                ? "Correct outcome"
                : "Sharpening"
          }
          profile={
            <Link
              className="button button--quiet icon-button"
              to="/profile"
              search={scopedSearch(search, context.guildId, {
                id: profile.discord_id,
              })}
              disabled={busy}
              aria-label={`Open ${name} in Front Office`}
              title="Open profile in Front Office"
            >
              <UserRound size={19} aria-hidden />
            </Link>
          }
          player={
            <WorkPlayer
              name={name}
              number={profile.person.number}
              detail={detail}
              prominent
            />
          }
          footer={
            <ScanFooter
              primary={actions}
              busy={busy}
              onFind={onFind}
              onOptions={onOptions}
            />
          }
        >
          {session && !session.inline && eventName && mode === "receipt" && (
            <h3>{eventName}</h3>
          )}
          {form}
        </WorkPane>
      )}
    />
  );
}
