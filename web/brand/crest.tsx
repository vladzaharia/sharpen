import { useState } from "react";
import { contrastingInk, isColor } from "../../src/core/theme";

export type CrestSize = 22 | 32 | 48 | 56;

export type CrestTeam = {
  name: string;
  logoUrl?: string | null;
  initials?: string;
  colour?: string | null;
};

/** A club's selected logo and its configured fallback travel together. */
export function clubCrest(team: {
  name: string;
  logo?: string | null;
  color?: string | null;
}): CrestTeam {
  return { name: team.name, logoUrl: team.logo, colour: team.color };
}

function CrestImage({
  team,
  size,
  decorative,
}: {
  team: CrestTeam;
  size: CrestSize;
  decorative: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const name = team.name.trim();
  if (team.logoUrl && !failed)
    return (
      <img
        className="crest crest--logo"
        src={team.logoUrl}
        width={size}
        height={size}
        alt={decorative ? "" : name}
        aria-hidden={decorative || undefined}
        onError={() => setFailed(true)}
      />
    );
  if (!name && !team.initials?.trim())
    return (
      <span
        style={{ width: size, height: size }}
        aria-hidden="true"
        className="crest"
      />
    );
  const colour = isColor(team.colour) ? team.colour : null;
  const letters =
    team.initials?.trim() ||
    name
      .split(/\s+/)
      .map((word) => Array.from(word)[0])
      .join("");
  const initials = Array.from(letters.toUpperCase()).slice(0, 2).join("");
  return (
    <svg
      className="crest"
      width={size}
      height={size}
      viewBox="0 0 40 40"
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : name || initials}
      aria-hidden={decorative || undefined}
    >
      <path
        d="M3 3H37V23Q37 32 20 39Q3 32 3 23Z"
        fill={colour ?? "var(--inverse)"}
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <text
        className="crest__initials"
        x="20"
        y="26"
        fontSize={initials.length > 1 ? 18 : 22}
        fill={colour ? contrastingInk(colour) : "var(--snow)"}
      >
        {initials}
      </text>
    </svg>
  );
}

/** Keep the original logo's aspect ratio. Reset a failed image when changing clubs. */
export function Crest({
  team,
  size = 48,
  decorative = false,
}: {
  team: CrestTeam;
  size?: CrestSize;
  decorative?: boolean;
}) {
  return (
    <CrestImage
      key={team.logoUrl}
      team={team}
      size={size}
      decorative={decorative}
    />
  );
}
