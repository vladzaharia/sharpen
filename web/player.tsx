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
        <strong className="scan-jersey">
          <small>#</small>
          {profile.person.number}
        </strong>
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
            <span className="jersey-pill">#{profile.person.number}</span>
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

type Reservation = Profile["reservations"][number];
const rinkDay = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
});
function activeReservations(profile: Profile) {
  const now = Date.now() / 1000;
  return profile.reservations
    .filter((booking) => !booking.cancelled && !booking.completed_at)
    .sort((a, b) => Math.abs(a.starts_at - now) - Math.abs(b.starts_at - now));
}
const bookingId = (booking: Reservation) =>
  `${booking.session_id}:${booking.slot}`;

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
  manual = false,
  scan = false,
  onSaved,
  busyChange,
}: {
  context: ProfileContext;
  manual?: boolean;
  scan?: boolean;
  onSaved: (message: string) => void;
  busyChange?: (busy: boolean) => void;
}) {
  const { hollows, guildId, csrf } = context;
  const [profile, setProfile] = useState(context.profile);
  const [preferred, setPreferred] = useState(profile.preferred_hollow || "");
  const [current, setCurrent] = useState(profile.current_hollow || "");
  const active = manual ? [] : activeReservations(profile);
  const [selected, setSelected] = useState(
    active[0] ? bookingId(active[0]) : "",
  );
  const [extra, setExtra] = useState(false);
  const [override, setOverride] = useState<string>();
  const [cycles, setCycles] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState("");
  const write = useWrite(guildId, csrf, true);
  const booking = active.find((entry) => bookingId(entry) === selected);
  const today = rinkDay.format(Date.now());
  const latest =
    !manual && !extra
      ? profile.reservations
          .filter(
            (entry) =>
              !entry.cancelled &&
              entry.completed_at &&
              rinkDay.format(entry.completed_at) === today,
          )
          .sort((a, b) => (b.completed_at ?? 0) - (a.completed_at ?? 0))[0]
      : undefined;
  const hollow =
    override ??
    (booking?.hollow_id || (scan ? preferred : playerHollow(profile)) || "");
  const baseline = scan ? current : profile.current_hollow;
  const corrected = scan && current !== (profile.current_hollow || "");
  const changed = Boolean(
    hollow && hollow !== (booking?.hollow_id || baseline),
  );
  const needsPasses =
    changed ||
    Boolean(
      booking && (corrected ? current !== hollow : booking.hollow_change),
    );
  const completeFields = !scan || Boolean(preferred && current);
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
          hollow,
          equipmentEpoch: context.equipment?.epoch,
          cyclesPerBlade: passes,
          hollowChangeConfirmed: changed,
          ...(scan ? { confirmProfileHollows: true, ...profileFields } : {}),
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
        if (needsPasses && !confirming) setConfirming(true);
        else void save();
      }}
    >
      <fieldset disabled={write.isPending} className="stack">
        {scan && (
          <>
            {latest?.outcome !== "not-sharpened" && (
              <ScanInstructions
                ring={hollows.find(
                  (ring) =>
                    ring.id ===
                    (latest
                      ? latest.actual_hollow_id || latest.hollow_id
                      : hollow),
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
                    ? latest.actual_cycles_per_blade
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
          </>
        )}
        {latest ? (
          <>
            <div className="record">
              <span className="record-label">
                <strong>{latest.description}</strong>
                <span>{when(latest.starts_at)}</span>
              </span>
              {!scan && (
                <HollowValue
                  id={latest.actual_hollow_id || latest.hollow_id}
                  catalog={hollows}
                />
              )}
              <Badge tone="success">
                {latest.outcome === "not-sharpened"
                  ? "Not sharpened"
                  : "Complete"}
              </Badge>
            </div>
            <Button onClick={() => setExtra(true)}>
              {active.length
                ? "Review next reservation"
                : "Record another sharpening"}
            </Button>
          </>
        ) : (
          <>
            {active.length > 1 && (
              <Field label="Reservation">
                <Options
                  value={selected}
                  options={active.map((entry) => ({
                    id: bookingId(entry),
                    name: `${entry.description} · ${when(entry.starts_at)}`,
                  }))}
                  onChange={(e) => {
                    setSelected(e.target.value);
                    setOverride(undefined);
                    setCycles(undefined);
                    setConfirming(false);
                  }}
                />
              </Field>
            )}
            {booking && (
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
