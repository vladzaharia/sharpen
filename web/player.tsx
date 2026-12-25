import { daysAway } from "../src/core/game-clock";
import { playerHollow } from "../src/hollows";
import type { Profile } from "../src/profiles";
import { bookedWork, bookingOutcome } from "../src/sharpening/work";
import { JerseyDisc } from "./brand";
import type { Hollow } from "./client";
import { type ServerClock, serverNowMs } from "./server-clock";
import type { WorkTarget } from "./sharpening";
import { Avatar, HollowValue } from "./ui";

export function Identity({ profile }: { profile: Profile }) {
  const name = profile.name;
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

export function activeReservations(
  profile: Pick<Profile, "reservations">,
  timeZone: string,
  sample?: ServerClock,
) {
  const now = serverNowMs(sample) / 1000;
  return profile.reservations
    .filter(
      (booking) =>
        !booking.cancelled &&
        !booking.completed_at &&
        (booking.starts_at >= now ||
          daysAway(booking.starts_at, now, timeZone) === 0),
    )
    .sort((a, b) => Math.abs(a.starts_at - now) - Math.abs(b.starts_at - now));
}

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
  const now = serverNowMs(sample) / 1000;
  const work = profile.history
    .filter((r) =>
      target.kind === "event"
        ? r.session_id === target.id
        : r.session_id.startsWith("manual:") &&
          daysAway(r.created_at / 1000, now, zone) === 0,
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
