import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { ChevronRight, ScanLine, UserRound, X } from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  useDeferredValue,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  confirmPasses,
  HOLLOW_CHANGE_PASSES,
  HOLLOW_CHANGE_RULE,
  PASSES_PER_BLADE,
} from "../src/copy";
import { playerHollow } from "../src/hollows";
import type { Profile } from "../src/profiles";
import { DEFAULT_SETTINGS } from "../src/settings";
import { directoryQuery, type Hollow, type ProfileContext } from "./client";
import { ScanFooter } from "./scan-result";
import { WorkChoice, type WorkTarget } from "./sharpening";
import {
  Avatar,
  Button,
  ConfirmDialog,
  Empty,
  Field,
  formData,
  HollowSelect,
  HollowValue,
  IconButton,
  Notice,
  Pending,
  RingImage,
  Sheet,
  StatusBadge,
  toast,
  when,
} from "./ui";
import { useWrite } from "./use-write";
import { scopedSearch } from "./workspace";

const jerseyGlyphs = import.meta.glob<string>("../assets/emojis/number_*.png", {
  eager: true,
  query: "?url",
  import: "default",
});
export function JerseyNumber({
  number,
  large,
}: {
  number: string;
  large?: boolean;
}) {
  return (
    <span
      role="img"
      aria-label={`Jersey ${number}`}
      className={
        large ? "jersey-number scan-jersey" : "jersey-number jersey-pill"
      }
    >
      {Array.from(number, (digit, i) => (
        <span
          key={number.slice(0, i + 1)}
          className="jersey-digit"
          style={{
            maskImage: `url(${jerseyGlyphs[`../assets/emojis/number_${digit}.png`]})`,
          }}
        />
      ))}
    </span>
  );
}

export function Identity({
  profile,
  jerseyFirst = false,
}: {
  profile: Profile;
  jerseyFirst?: boolean;
}) {
  const name = profile.person.name || profile.discord_name;
  return (
    <span className={jerseyFirst ? "identity identity--scan" : "identity"}>
      {jerseyFirst && profile.person.number && (
        <JerseyNumber number={profile.person.number} large />
      )}
      <Avatar
        name={name}
        src={
          profile.avatar
            ? `/avatars/${profile.discord_id}/${profile.avatar}.png`
            : undefined
        }
        size={42}
      />
      <span className="record-label">
        <strong>
          {name}{" "}
          {!jerseyFirst && profile.person.number && (
            <JerseyNumber number={profile.person.number} />
          )}
        </strong>
        <span className="team-name">
          {!profile.person.team_override && profile.team?.logo_emoji_id && (
            <img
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
  const list = search.data?.profiles ?? [];
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = input.trim();
    if (value === q && list.length === 1 && list[0]) onPick(list[0]);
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
          placeholder="Name, number, or team"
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
      {search.error && <Notice tone="error">{search.error.message}</Notice>}
      {search.data &&
        q &&
        (list.length ? (
          <div className="record-list lookup-results">
            {list.map((person) => (
              <button
                type="button"
                className="record record--link"
                key={person.discord_id}
                onClick={() => onPick(person)}
              >
                <Identity profile={person} />
                <HollowValue
                  id={playerHollow(person)}
                  catalog={search.data.hollows}
                />
                <ChevronRight size={17} aria-hidden />
              </button>
            ))}
          </div>
        ) : (
          <Empty>No matching players.</Empty>
        ))}
    </search>
  );
}

function activeReservations(profile: Profile, rinkDay: Intl.DateTimeFormat) {
  const now = Date.now() / 1000;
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

function ScanInstructions({
  ring,
  passes,
}: {
  ring?: Hollow;
  passes?: number | null;
}) {
  return (
    <section className="scan-instructions" aria-label="Sharpening instructions">
      <div className="scan-ring">
        {ring && <RingImage ring={ring} size={72} />}
        <dl>
          <dt>Hollow</dt>
          <dd>
            {ring ? (
              <>
                <strong>{ring.label.replace(/"( FIRE)?$/, "″")}</strong>
                <span>{ring.kind} ring</span>
              </>
            ) : (
              "Choose hollow"
            )}
          </dd>
        </dl>
      </div>
      {passes != null && (
        <dl className="scan-passes">
          <dt>Passes</dt>
          <dd>
            <strong>{passes}</strong>
          </dd>
        </dl>
      )}
    </section>
  );
}

export function SharpenForm({
  context,
  scanTarget,
  eventName,
  onSaved,
  busyChange,
  actionHost,
  onNext,
}: {
  context: ProfileContext;
  scanTarget?: WorkTarget;
  eventName?: string;
  onSaved: (message: string) => void;
  busyChange?: (busy: boolean) => void;
  /** Where a scan result shows its resolving action: the sheet footer. */
  actionHost?: HTMLElement | null;
  onNext?: () => void;
}) {
  const formId = useId();
  const scan = Boolean(scanTarget);
  const { hollows, guildId, csrf } = context;
  const [profile, setProfile] = useState(context.profile);
  const [preferred, setPreferred] = useState(profile.preferred_hollow || "");
  const [current, setCurrent] = useState(profile.current_hollow || "");
  const rinkDay = new Intl.DateTimeFormat("en-US", {
    timeZone: context.timeZone ?? DEFAULT_SETTINGS.timeZone,
  });
  const active = activeReservations(profile, rinkDay);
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
    active[0] ? { kind: "event", id: active[0].session_id } : { kind: "adhoc" },
  );
  const target = scanTarget ?? chosen;
  const [extra, setExtra] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [override, setOverride] = useState<string>();
  const [cycles, setCycles] = useState<string>();
  const [confirming, setConfirming] = useState(false);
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
  const recorded =
    target.kind === "event"
      ? profile.reservations.find(
          (entry) =>
            entry.session_id === target.id &&
            !entry.cancelled &&
            entry.completed_at,
        )
      : undefined;
  const reversing = correcting && booking?.outcome === "sharpened";
  const today = rinkDay.format(Date.now());
  const completedBookings = profile.reservations
    .filter((r) => !r.cancelled && r.completed_at)
    .map((r) => ({
      session_id: r.session_id,
      description: r.description,
      starts_at: r.starts_at,
      completed_at: r.completed_at ?? 0,
      hollow: r.actual_hollow_id || r.hollow_id,
      passes: r.actual_cycles_per_blade,
      outcome: r.outcome,
    }));
  const history = profile.history.map((r) => ({
    session_id: r.session_id,
    description: r.description,
    starts_at: r.created_at / 1000,
    completed_at: r.created_at,
    hollow: r.hollow_id,
    passes: r.passes_per_blade,
    outcome: "sharpened",
  }));
  const latest =
    scan && !extra && !correcting
      ? [...completedBookings, ...history]
          .filter((r) =>
            target.kind === "event"
              ? r.session_id === target.id
              : r.session_id.startsWith("manual:") &&
                rinkDay.format(r.completed_at) === today,
          )
          .sort((a, b) => b.completed_at - a.completed_at)[0]
      : undefined;
  const hollow = override ?? (booking?.hollow_id || preferred || "");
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
  const canComplete = Boolean(booking) || completeFields;
  const minimumPasses = needsPasses ? HOLLOW_CHANGE_PASSES : 1;
  const defaultPasses = Math.max(
    minimumPasses,
    context.equipment?.cyclesPerBlade ?? DEFAULT_SETTINGS.cyclesPerBlade,
  );
  const passes = Number(cycles || defaultPasses);
  const validPasses =
    Number.isInteger(passes) && passes >= minimumPasses && passes <= 20;
  const dirty = corrected || preferred !== (profile.preferred_hollow || "");
  const profileFields = {
    currentHollow: current,
    preferredHollow: preferred,
    expectedCurrentHollow: profile.current_hollow,
    expectedPreferredHollow: profile.preferred_hollow,
  };

  async function save(onlyHollows = false, skipped = false) {
    if (!skipped && !canComplete) return;
    if (onlyHollows && !completeFields) return;
    busyChange?.(true);
    try {
      if (onlyHollows) {
        const result = await write.mutateAsync({
          action: "profile-hollows",
          profileId: profile.discord_id,
          ...profileFields,
        });
        if (result.profile) setProfile(result.profile);
        toast("Hollows saved.");
      } else {
        await write.mutateAsync({
          action: booking ? "profile-complete" : "profile-sharpen",
          profileId: profile.discord_id,
          sessionId: booking?.session_id,
          slot: booking?.slot,
          eventId: target.kind === "event" && !booking ? target.id : undefined,
          hollow: skipped ? booking?.hollow_id : hollow,
          pairs: skipped ? 0 : undefined,
          correct: correcting || undefined,
          equipmentEpoch: context.equipment?.epoch,
          cyclesPerBlade: passes,
          hollowChangeConfirmed: changed,
          confirmProfileHollows: completeFields && !skipped,
          ...profileFields,
        });
        onSaved(
          skipped
            ? "Not sharpened."
            : booking
              ? "Reservation completed."
              : "Sharpening recorded.",
        );
      }
    } catch {
      // Keep draft values and the operation ID for a retry.
    } finally {
      busyChange?.(false);
    }
  }
  const workFields = (
    <div className="form-grid">
      <HollowSelect
        label="Actual hollow"
        catalog={hollows}
        value={hollow}
        onChange={(value) => editHollow(setOverride, value)}
        required
        disabled={write.isPending}
      />
      <Field label={PASSES_PER_BLADE}>
        <input
          type="number"
          inputMode="numeric"
          min={minimumPasses}
          max="20"
          value={cycles ?? String(defaultPasses)}
          onChange={(e) => {
            setCycles(e.target.value);
            setConfirming(false);
          }}
          placeholder={String(defaultPasses)}
        />
      </Field>
    </div>
  );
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
      }).format(latest.completed_at)
    : "";
  const notSharpened = booking && (!correcting || reversing) && (
    <Button
      variant={reversing ? "primary" : undefined}
      disabled={write.isPending}
      onClick={() => void save(false, true)}
    >
      Not sharpened
    </Button>
  );
  const complete = !reversing && (
    <Button
      variant="primary"
      type="submit"
      form={formId}
      disabled={!canComplete || !hollow || !validPasses || write.isPending}
    >
      {booking ? "Complete reservation" : "Record sharpening"}
    </Button>
  );
  /** The resolving action. On a scan result it lives in the sheet footer. */
  const resolving = latest
    ? onNext && (
        <Button variant="primary" onClick={onNext}>
          <ScanLine size={18} aria-hidden /> Scan next
        </Button>
      )
    : reversing
      ? notSharpened
      : complete;
  return (
    <form
      id={formId}
      className="stack"
      onSubmit={(e) => {
        formData(e);
        if (!canComplete || !hollow || !validPasses || latest) return;
        if (target.kind === "event" && !target.id) return;
        if (needsPasses) setConfirming(true);
        else void save();
      }}
    >
      <fieldset disabled={write.isPending} className="stack">
        {scan && latest?.outcome !== "not-sharpened" && (
          <ScanInstructions
            ring={hollows.find(
              (ring) => ring.id === (latest ? latest.hollow : hollow),
            )}
            passes={
              latest
                ? latest.passes
                : hollow && (current || booking) && validPasses
                  ? passes
                  : null
            }
          />
        )}
        <div className="form-grid scan-hollows">
          <HollowSelect
            label="Preferred hollow"
            catalog={hollows}
            value={preferred}
            onChange={(value) => editHollow(setPreferred, value)}
            required={!booking}
            disabled={write.isPending}
          />
          <HollowSelect
            label="Current hollow"
            catalog={hollows}
            value={current}
            onChange={(value) => editHollow(setCurrent, value)}
            required={!booking}
            disabled={write.isPending}
          />
        </div>
        {dirty && (
          <Button
            className="inline-action"
            disabled={!completeFields || write.isPending}
            onClick={() => void save(true)}
          >
            Save hollows
          </Button>
        )}
        {latest ? (
          <>
            <Notice tone="warning">Already recorded at {recordedAt}</Notice>
            <div className="record">
              <span className="record-label">
                <strong>{latest.description}</strong>
                <span>{when(latest.starts_at, context.timeZone)}</span>
              </span>
              {!scan && <HollowValue id={latest.hollow} catalog={hollows} />}
              {latest.outcome === "not-sharpened" ? (
                <StatusBadge status="not-sharpened" />
              ) : (
                <StatusBadge status="sharpened">Complete</StatusBadge>
              )}
            </div>
            {target.kind === "adhoc" && (
              <Button onClick={() => setExtra(true)}>Sharpen again</Button>
            )}
            {recorded && (
              <Button onClick={() => setCorrecting(true)}>
                Correct outcome
              </Button>
            )}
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
            {scan && !booking && (
              <div className="record">
                <strong>
                  {target.kind === "adhoc" ? "Ad-hoc" : eventName}
                </strong>
                <span>2 skates</span>
              </div>
            )}
            {booking && scan && (
              <div className="record">
                <span className="record-label">
                  <strong>{booking.description}</strong>
                  <span>
                    {when(booking.starts_at, context.timeZone)} · 2 skates
                  </span>
                </span>
              </div>
            )}
            {scan ? (
              <details className="scan-work-details">
                <summary>Sharpening details</summary>
                <div className="disclosure-body">{workFields}</div>
              </details>
            ) : (
              workFields
            )}
            {needsPasses && canComplete && (
              <Notice tone="warning">{HOLLOW_CHANGE_RULE}</Notice>
            )}
            {write.error && !confirming && (
              <Notice tone="error">{write.error.message}</Notice>
            )}
            {!actionHost && (
              <div className="scan-submit">
                {complete}
                {notSharpened}
              </div>
            )}
            {actionHost && !reversing && notSharpened}
            {correcting && (
              <Button onClick={() => setCorrecting(false)}>Back</Button>
            )}
          </>
        )}
        {latest && write.error && (
          <Notice tone="error">{write.error.message}</Notice>
        )}
      </fieldset>
      {actionHost && resolving && createPortal(resolving, actionHost)}
      {confirming && (
        <ConfirmDialog
          title="Hollow changed"
          confirm={confirmPasses(passes)}
          cancel="Back"
          onConfirm={() => void save()}
          onClose={() => setConfirming(false)}
          busy={write.isPending}
          error={write.error}
        >
          {!scan && (
            <div className="record">
              <strong>Sharpen to</strong>
              <HollowValue id={hollow} catalog={hollows} />
            </div>
          )}
          <Notice tone="warning">{HOLLOW_CHANGE_RULE}</Notice>
        </ConfirmDialog>
      )}
    </form>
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
}) {
  const [busy, setBusy] = useState(false);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const search = useSearch({ strict: false });
  const { profile } = context;
  const name = profile.person.name || profile.discord_name;
  const title = [
    profile.person.number && `Jersey ${profile.person.number}`,
    name,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Sheet
      title={title}
      onClose={onClose}
      busy={busy}
      titleContent={
        <div className="scan-title">
          <div className="scan-identity">
            <Identity profile={profile} jerseyFirst />
          </div>
          <Link
            className="button button--quiet icon-button"
            to="/profile"
            search={scopedSearch(search, context.guildId, {
              id: profile.discord_id,
            })}
            aria-label="Profile"
            title="Profile"
          >
            <UserRound size={19} aria-hidden />
          </Link>
        </div>
      }
      footer={
        <ScanFooter host={setHost} onFind={onFind} onOptions={onOptions} />
      }
    >
      <SharpenForm
        context={context}
        scanTarget={target}
        eventName={eventName}
        onSaved={(message) => onSaved(message, name)}
        busyChange={setBusy}
        actionHost={host}
        onNext={onNext}
      />
    </Sheet>
  );
}
