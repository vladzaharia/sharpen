import { Trophy } from "lucide-react";
import { KNOWN_DISCORD, KNOWN_LEAGUE, NOT_LINKED } from "../../src/copy";
import { DISCORD_PATH } from "../../src/core/discord-mark";
import type { KnownSigns } from "../../src/people/facts";
import { Styles } from "../shell/styles";
import styles from "./known-from.css?url";

export function DiscordSign() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path fill="currentColor" d={DISCORD_PATH} />
    </svg>
  );
}

export function LeagueSign({ mark }: { mark?: string }) {
  return mark ? (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path fill="currentColor" d={mark} />
    </svg>
  ) : (
    <Trophy size={20} aria-hidden="true" />
  );
}

/**
 * Where a person is known from, in two fixed places: Discord, then the league. A missing one is
 * empty, or a dashed ring where the team expects it; the ring is a button when linking is offered.
 */
export function KnownFrom({
  known,
  onLink,
}: {
  known: KnownSigns;
  onLink?: () => void;
}) {
  const place = (side: "discord" | "league") => {
    const has = side === "discord" ? known.discord !== null : known.league;
    if (has) {
      const name = side === "discord" ? KNOWN_DISCORD : KNOWN_LEAGUE;
      const hover =
        side === "discord"
          ? known.discord || name
          : [`${known.league?.name} roster`, known.league?.number]
              .filter(Boolean)
              .join(", ");
      return (
        <span
          className="known__sign"
          role="img"
          aria-label={name}
          title={hover}
        >
          {side === "discord" ? (
            <DiscordSign />
          ) : (
            <LeagueSign mark={known.league?.mark} />
          )}
        </span>
      );
    }
    if (known.missing !== side) return <span className="known__sign" />;
    return onLink ? (
      <button
        type="button"
        className="known__sign known__missing"
        aria-label={NOT_LINKED}
        title={NOT_LINKED}
        onClick={onLink}
      />
    ) : (
      <span
        className="known__sign known__missing"
        role="img"
        aria-label={NOT_LINKED}
        title={NOT_LINKED}
      />
    );
  };
  return (
    <span className="known">
      <Styles href={styles} />
      {place("discord")}
      {place("league")}
    </span>
  );
}

const both: KnownSigns = {
  discord: "hollander24",
  league: { name: "League", number: "24" },
  missing: null,
};
export const states = {
  Both: () => <KnownFrom known={both} />,
  "Discord only": () => <KnownFrom known={{ ...both, league: null }} />,
  "Not linked": () => (
    <KnownFrom known={{ ...both, discord: null, missing: "discord" }} />
  ),
  "Not linked, with a way to": () => (
    <KnownFrom
      known={{ ...both, discord: null, missing: "discord" }}
      onLink={() => {}}
    />
  ),
};
