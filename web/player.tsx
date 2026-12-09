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
  when,
} from "./ui";
import { useWrite } from "./use-write";

export function Identity({ profile }: { profile: Profile }) {
  const name = profile.person.name || profile.discord_name;
  return (
    <span className="identity">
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
          {profile.person.number && (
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
function activeReservations(profile: Profile) {
  const now = Date.now() / 1000;
  return profile.reservations
    .filter((booking) => !booking.cancelled && !booking.completed_at)
    .sort((a, b) => Math.abs(a.starts_at - now) - Math.abs(b.starts_at - now));
}
const bookingId = (booking: Reservation) =>
  `${booking.session_id}:${booking.slot}`;

export function SharpenForm({
  context,
  manual = false,
  onSaved,
  busyChange,
}: {
  context: ProfileContext;
  manual?: boolean;
  onSaved: (message: string) => void;
  busyChange?: (busy: boolean) => void;
}) {
  const { profile, hollows, guildId, csrf } = context;
  const active = manual ? [] : activeReservations(profile);
  const first = active[0];
  const latest =
    !manual &&
    profile.reservations.find(
      (booking) => !booking.cancelled && booking.completed_at,
    );
  const [selected, setSelected] = useState(first ? bookingId(first) : "");
  const [extra, setExtra] = useState(false);
  const [hollow, setHollow] = useState(
    first?.hollow_id || playerHollow(profile) || "",
  );
  const [cycles, setCycles] = useState(first?.hollow_change ? "10" : "");
  const [confirming, setConfirming] = useState(false);
  const write = useWrite(guildId, csrf, true);
  const booking = active.find((entry) => bookingId(entry) === selected);
  const original = booking?.hollow_id || profile.current_hollow;
  const needsPasses = Boolean(
    booking?.hollow_change || (hollow && hollow !== original),
  );
  const changed = Boolean(hollow && hollow !== original);
  async function save() {
    busyChange?.(true);
    try {
      await write.mutateAsync({
        action: booking ? "profile-complete" : "profile-sharpen",
        profileId: profile.discord_id,
        sessionId: booking?.session_id,
        slot: booking?.slot,
        hollow,
        equipmentEpoch: context.equipment?.epoch,
        cyclesPerBlade: needsPasses
          ? Math.max(10, Number(cycles))
          : cycles
            ? Number(cycles)
            : undefined,
        hollowChangeConfirmed: changed,
      });
      onSaved(booking ? "Reservation completed." : "Sharpening recorded.");
    } catch {
      // Keep the same draft and idempotency key for a retry.
    } finally {
      busyChange?.(false);
    }
  }
  if (latest && !first && !extra)
    return (
      <div className="stack">
        <div className="record">
          <span className="record-label">
            <strong>{latest.description}</strong>
            <span>{when(latest.starts_at)}</span>
          </span>
          <HollowValue
            id={latest.actual_hollow_id || latest.hollow_id}
            catalog={hollows}
          />
          <Badge tone="success">
            {latest.outcome === "not-sharpened" ? "Not sharpened" : "Complete"}
          </Badge>
        </div>
        <Button onClick={() => setExtra(true)}>
          Record another sharpening
        </Button>
      </div>
    );
  if (confirming)
    return (
      <div className="stack">
        <div className="record">
          <strong>Actual hollow</strong>
          <HollowValue id={hollow} catalog={hollows} />
        </div>
        <Notice tone="warning">Confirm at least 10 passes per blade.</Notice>
        {write.error && <Notice tone="error">{write.error.message}</Notice>}
        <div className="actions">
          <Button
            variant="primary"
            disabled={write.isPending}
            onClick={() => void save()}
          >
            Confirm 10 passes
          </Button>
          <Button
            disabled={write.isPending}
            onClick={() => setConfirming(false)}
          >
            Back
          </Button>
        </div>
      </div>
    );
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        formData(event);
        if (needsPasses) setConfirming(true);
        else void save();
      }}
    >
      <fieldset disabled={write.isPending} className="stack">
        {active.length > 1 && (
          <Field label="Reservation">
            <Options
              value={selected}
              options={active.map((entry) => ({
                id: bookingId(entry),
                name: `${entry.description} · ${when(entry.starts_at)}`,
              }))}
              onChange={(e) => {
                const value = e.target.value;
                const next = active.find((entry) => bookingId(entry) === value);
                setSelected(value);
                setHollow(next?.hollow_id || "");
                setCycles(next?.hollow_change ? "10" : "");
              }}
            />
          </Field>
        )}
        {booking && (
          <div className="record">
            <span className="record-label">
              <strong>{booking.description}</strong>
              <span>{when(booking.starts_at)}</span>
            </span>
            <HollowValue id={booking.hollow_id} catalog={hollows} />
          </div>
        )}
        <div className="form-grid">
          <HollowSelect
            label="Actual hollow"
            catalog={hollows}
            value={hollow}
            onChange={setHollow}
            required
            disabled={write.isPending}
          />
          <Field label="Passes per blade">
            <input
              type="number"
              inputMode="numeric"
              min={needsPasses ? 10 : 1}
              max="20"
              value={needsPasses && Number(cycles) < 10 ? "10" : cycles}
              onChange={(e) => setCycles(e.target.value)}
              placeholder="Server default"
            />
          </Field>
        </div>
        {needsPasses && (
          <Notice tone="warning">Hollow change · 10 passes per blade</Notice>
        )}
        {write.error && <Notice tone="error">{write.error.message}</Notice>}
        <Button
          variant="primary"
          type="submit"
          disabled={write.isPending || !hollow}
        >
          {booking ? "Complete reservation" : "Record sharpening"}
        </Button>
      </fieldset>
    </form>
  );
}
