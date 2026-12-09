import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Search } from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from "react";
import { playerHollow } from "../src/hollows";
import type { Profile } from "../src/profiles";
import { DEFAULT_SETTINGS } from "../src/settings";
import { directoryQuery, type Hollow, type ProfileContext } from "./client";
import {
  Avatar,
  Badge,
  Button,
  Empty,
  Field,
  formData,
  HollowSelect,
  HollowValue,
  Notice,
  Options,
  Pending,
  RingImage,
  when,
} from "./ui";
import { useWrite } from "./use-write";

const jerseyGlyphs = import.meta.glob<string>("../assets/emojis/number_*.png", {
  eager: true,
  query: "?url",
  import: "default",
});
function JerseyNumber({ number, large }: { number: string; large?: boolean }) {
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
      <form className="search-row" onSubmit={submit}>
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
        <Button type="submit" aria-label="Search">
          <Search size={18} aria-hidden />
        </Button>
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

const rinkDay = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
});
function activeReservations(profile: Profile) {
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
  source,
  passes,
}: {
  ring?: Hollow;
  source: string;
  passes?: number | null;
}) {
  return (
    <section className="scan-instructions" aria-label="Sharpening instructions">
      <div className="scan-ring">
        {ring && <RingImage ring={ring} size={72} />}
        <dl>
          <dt>{source}</dt>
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
      <dl className="scan-passes">
        <dt>Passes per blade</dt>
        <dd>
          <strong>{passes ?? "—"}</strong>
        </dd>
      </dl>
    </section>
  );
}

export function SharpenForm({
  context,
  scan = false,
  onSaved,
  busyChange,
}: {
  context: ProfileContext;
  scan?: boolean;
  onSaved: (message: string) => void;
  busyChange?: (busy: boolean) => void;
}) {
  const { hollows, guildId, csrf } = context;
  const [profile, setProfile] = useState(context.profile);
  const [preferred, setPreferred] = useState(profile.preferred_hollow || "");
  const [current, setCurrent] = useState(profile.current_hollow || "");
  const active = activeReservations(profile);
  const events = [
    ...active.map((b) => ({
      id: b.session_id,
      name: `${b.description} · ${when(b.starts_at)}`,
    })),
    ...(context.events ?? [])
      .filter((e) => !active.some((b) => b.session_id === e.id))
      .map((e) => ({
        id: e.id,
        name: `${e.description} · ${when(e.startsAt)}`,
      })),
  ];
  const [selected, setSelected] = useState(events[0]?.id || "");
  const [purpose, setPurpose] = useState<"event" | "adhoc">(
    active.length ? "event" : "adhoc",
  );
  const [choosing, setChoosing] = useState(!scan);
  const [extra, setExtra] = useState(false);
  const [override, setOverride] = useState<string>();
  const [cycles, setCycles] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState("");
  const write = useWrite(guildId, csrf, true);
  const booking =
    purpose === "event"
      ? active.find((entry) => entry.session_id === selected)
      : undefined;
  const today = rinkDay.format(Date.now());
  const completedBookings = profile.reservations
    .filter((r) => !r.cancelled && r.completed_at)
    .map((r) => ({
      description: r.description,
      starts_at: r.starts_at,
      completed_at: r.completed_at ?? 0,
      hollow: r.actual_hollow_id || r.hollow_id,
      passes: r.actual_cycles_per_blade,
      outcome: r.outcome,
    }));
  const history = profile.history.map((r) => ({
    description: r.description,
    starts_at: r.created_at / 1000,
    completed_at: r.created_at,
    hollow: r.hollow_id,
    passes: r.passes_per_blade,
    outcome: "sharpened",
  }));
  const latest =
    scan && !extra
      ? [...completedBookings, ...history]
          .filter((r) => rinkDay.format(r.completed_at) === today)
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
  const minimumPasses = needsPasses ? 10 : 1;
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

  async function save(onlyHollows = false) {
    if (!completeFields) return;
    busyChange?.(true);
    setNotice("");
    try {
      if (onlyHollows) {
        const result = await write.mutateAsync({
          action: "profile-hollows",
          profileId: profile.discord_id,
          ...profileFields,
        });
        if (result.profile) setProfile(result.profile);
        setNotice("Hollows saved.");
      } else {
        await write.mutateAsync({
          action: booking ? "profile-complete" : "profile-sharpen",
          profileId: profile.discord_id,
          sessionId: booking?.session_id,
          slot: booking?.slot,
          eventId: purpose === "event" && !booking ? selected : undefined,
          hollow,
          equipmentEpoch: context.equipment?.epoch,
          cyclesPerBlade: passes,
          hollowChangeConfirmed: changed,
          confirmProfileHollows: true,
          ...profileFields,
        });
        onSaved(booking ? "Reservation completed." : "Sharpening recorded.");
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
      <Field label="Passes per blade">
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
    setNotice("");
    setConfirming(false);
    write.reset();
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        formData(e);
        if (!completeFields || !hollow || !validPasses || latest) return;
        if (!choosing) {
          setChoosing(true);
          return;
        }
        if (purpose === "event" && !selected) return;
        if (needsPasses && !confirming) setConfirming(true);
        else void save();
      }}
    >
      <fieldset disabled={write.isPending} className="stack">
        {scan && latest?.outcome !== "not-sharpened" && (
          <ScanInstructions
            ring={hollows.find(
              (ring) => ring.id === (latest ? latest.hollow : hollow),
            )}
            source={
              latest
                ? "Recorded hollow"
                : override
                  ? "Actual hollow"
                  : booking
                    ? "Reservation hollow"
                    : "Preferred hollow"
            }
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
            required
            disabled={write.isPending}
          />
          <HollowSelect
            label="Current hollow"
            catalog={hollows}
            value={current}
            onChange={(value) => editHollow(setCurrent, value)}
            required
            disabled={write.isPending}
          />
        </div>
        {dirty && !confirming && (
          <Button
            className="inline-action"
            disabled={!completeFields || write.isPending}
            onClick={() => void save(true)}
          >
            Save hollows
          </Button>
        )}
        {notice && <Notice tone="success">{notice}</Notice>}

        {latest ? (
          <>
            <div className="record">
              <span className="record-label">
                <strong>{latest.description}</strong>
                <span>{when(latest.starts_at)}</span>
              </span>
              {!scan && <HollowValue id={latest.hollow} catalog={hollows} />}
              <Badge tone="success">
                {latest.outcome === "not-sharpened"
                  ? "Not sharpened"
                  : "Complete"}
              </Badge>
            </div>
            <Button
              onClick={() => {
                setExtra(true);
                setChoosing(true);
              }}
            >
              Sharpen
            </Button>
          </>
        ) : (
          <>
            {choosing && !confirming && (
              <>
                <fieldset className="work-choice">
                  <legend>Sharpening for</legend>
                  {(["event", "adhoc"] as const).map((value) => (
                    <label className="work-option" key={value}>
                      <input
                        type="radio"
                        name="purpose"
                        checked={purpose === value}
                        disabled={value === "event" && !events.length}
                        onChange={() => {
                          setPurpose(value);
                          setOverride(undefined);
                          setCycles(undefined);
                          write.reset();
                        }}
                      />
                      {value === "event" ? "Event" : "Ad-hoc"}
                    </label>
                  ))}
                </fieldset>
                {purpose === "event" && (
                  <Field label="Event">
                    <Options
                      value={selected}
                      options={events}
                      required
                      onChange={(e) => {
                        setSelected(e.target.value);
                        setOverride(undefined);
                        setCycles(undefined);
                      }}
                    />
                  </Field>
                )}
              </>
            )}
            {booking && (!choosing || confirming) && (
              <div className="record">
                <span className="record-label">
                  <strong>{booking.description}</strong>
                  <span>{when(booking.starts_at)} · 2 skates</span>
                </span>
                {!scan && (
                  <HollowValue id={booking.hollow_id} catalog={hollows} />
                )}
              </div>
            )}
            {!confirming &&
              (scan ? (
                <details className="scan-work-details">
                  <summary>Sharpening details</summary>
                  <div className="disclosure-body">{workFields}</div>
                </details>
              ) : (
                workFields
              ))}
            {confirming && !scan && (
              <div className="record">
                <strong>Sharpen to</strong>
                <HollowValue id={hollow} catalog={hollows} />
              </div>
            )}
            {needsPasses && completeFields && (
              <Notice tone="warning">
                {confirming
                  ? "Confirm at least 10 passes per blade."
                  : "Hollow change · At least 10 passes per blade"}
              </Notice>
            )}
            {write.error && <Notice tone="error">{write.error.message}</Notice>}
            <div className="scan-submit">
              <Button
                variant="primary"
                type="submit"
                disabled={
                  !completeFields || !hollow || !validPasses || write.isPending
                }
              >
                {confirming
                  ? `Confirm ${passes} passes`
                  : !choosing
                    ? "Sharpen"
                    : booking
                      ? "Complete reservation"
                      : "Record sharpening"}
              </Button>
              {confirming && (
                <Button onClick={() => setConfirming(false)}>Back</Button>
              )}
            </div>
          </>
        )}
        {latest && write.error && (
          <Notice tone="error">{write.error.message}</Notice>
        )}
      </fieldset>
    </form>
  );
}
