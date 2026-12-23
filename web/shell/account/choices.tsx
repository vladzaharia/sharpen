import { Check, UserRound, UsersRound } from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";
import { SearchField, Sweater } from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import type { Paint } from "../../../packages/ui/src/paint";
import { isColor } from "../../../packages/ui/src/palette";
import type { JerseyColors } from "../../../src/core/jerseys";
import type { HeaderTeam } from "../../apps/shell";
import { Crest, clubCrest } from "../../brand";
import type { Server } from "../apps";
import { Stripe } from "./parts";
import { findTeams } from "./words";

export type Club = HeaderTeam & { id: string; jerseyColors?: JerseyColors };
export type TeamPicker = {
  current?: Club;
  choices: readonly Club[];
  select: (id: string, close: () => void) => void;
  /** The team's next game. */
  next?: (id: string) => ReactNode;
};

/** From here on a name is found sooner than seen. */
const MANY = 4;

export function teamSign(team: Club, size: number): ReactElement {
  if (team.id === "all")
    return <UsersRound size={size * 0.72} strokeWidth={2.4} />;
  if (team.id === "none")
    return <UserRound size={size * 0.72} strokeWidth={2.4} />;
  return <Crest team={clubCrest(team)} size={size} decorative />;
}

function teamPaint({ id, color, jerseyColors }: Club): Paint {
  if (id === "all") return "snow";
  if (id === "none") return "steel";
  const team = color ?? jerseyColors?.home.primary;
  return team && isColor(team) ? { team } : "steel";
}

export function TeamStripes({
  current,
  choices,
  next,
  onChoose,
}: Omit<TeamPicker, "select"> & {
  /** True where the switch waits for the press to be seen. */
  onChoose: (id: string) => unknown;
}) {
  const [typed, type] = useState("");
  const [pressed, press] = useState<string>();
  const found = findTeams(choices, typed);
  const on = pressed ?? current?.id;
  return (
    <>
      {choices.length > MANY && (
        <div className="shell-account__find">
          <SearchField
            label="Find a team"
            hideLabel
            placeholder="Find a team"
            value={typed}
            onChange={(event) => type(event.currentTarget.value)}
          />
        </div>
      )}
      {found.length ? (
        <fieldset className="shell-account__stripes" aria-label="Team">
          {found.map((team) => (
            <Stripe
              key={team.id}
              paint={teamPaint(team)}
              sign={teamSign(team, 38)}
              name={team.name}
              fact={next?.(team.id)}
              on={team.id === on}
              onPress={() => {
                if (team.id !== current?.id) feel("light");
                // A switch made at once can be refused: then only `current` marks.
                press(onChoose(team.id) === true ? team.id : undefined);
              }}
            />
          ))}
        </fieldset>
      ) : (
        <p className="shell-account__none" role="status">
          No team by that name.
        </p>
      )}
    </>
  );
}

/** The person's clubs, each a sweater on its hanger. */
export function ClubRack({
  clubs,
  current,
  onChoose,
}: {
  clubs: readonly Server[];
  current?: string;
  onChoose: (id: string) => void;
}) {
  return (
    <fieldset className="shell-account__rack" aria-label="Club">
      {clubs.map(({ guildId, name, icon, identity }) => (
        <button
          type="button"
          className="shell-account__peg"
          key={guildId}
          data-club={guildId}
          aria-pressed={guildId === current}
          aria-label={
            identity?.number
              ? `${name}, ${identity.name} #${identity.number}`
              : undefined
          }
          onClick={() => {
            if (guildId !== current) feel("light");
            onChoose(guildId);
          }}
        >
          <span className="shell-account__hanger" aria-hidden>
            <svg viewBox="0 0 92 40" focusable="false" aria-hidden="true">
              <path d="M46 20V15C46 12 52 12 52 7A6 6 0 0 0 40 7M46 20 84 36H8Z" />
            </svg>
            {identity?.number ? (
              <Sweater
                number={identity.number}
                name={identity.name}
                colors={identity.jersey?.jerseyColors?.home}
              />
            ) : (
              <Sweater
                side="front"
                colors={identity?.jersey?.jerseyColors?.home}
                crest={{ name: name ?? "", logoUrl: icon }}
              />
            )}
          </span>
          {guildId === current && (
            <span className="shell-account__tick" aria-hidden>
              <Check size={15} strokeWidth={4} />
            </span>
          )}
          <b>{name}</b>
        </button>
      ))}
    </fieldset>
  );
}
