import { useState } from "react";

export type CrestSize = 22 | 32 | 48 | 56;

/** A team as the kit draws it. `colour` is any CSS colour from team data; without it the plate is Glass. */
export type CrestTeam = {
  name: string;
  logoUrl?: string | null;
  initials?: string;
  colour?: string | null;
};

const PLATE = "M9 2H31L38 9V31L31 38H9L2 31V9Z";

/** Dark ink on a light plate, light ink otherwise; anything that is not #rrggbb gets light ink. */
function inkOn(colour: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(colour);
  if (!m?.[1]) return "var(--ink)";
  const n = Number.parseInt(m[1], 16);
  const luma = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return luma > 150 ? "var(--canvas)" : "var(--ink)";
}

/** The team logo plain, or without one (or when it fails to load) an angular plate with a keyline and its initials in the display font. Size 22 inline, 32 in a list row, 48 on a detail page, 56 hero. `decorative` hides it from assistive tech when the name sits beside it. */
export function Crest({
  team,
  size = 48,
  decorative = false,
}: {
  team: CrestTeam;
  size?: CrestSize;
  decorative?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const fill = team.colour || "var(--raised)";
  const initials = (
    team.initials ??
    Array.from(team.name)[0] ??
    ""
  ).toUpperCase();
  if (team.logoUrl && failed !== team.logoUrl)
    return (
      <img
        className="crest crest--logo"
        src={team.logoUrl}
        width={size}
        height={size}
        alt={decorative ? "" : team.name}
        aria-hidden={decorative || undefined}
        onError={() => setFailed(team.logoUrl ?? null)}
      />
    );
  return (
    <svg
      className="crest"
      width={size}
      height={size}
      viewBox="0 0 40 40"
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : team.name}
      aria-hidden={decorative || undefined}
    >
      <path d={PLATE} fill={fill} />
      <text
        className="crest__initials"
        x="20"
        y="27.6"
        fontSize="22"
        fill={team.colour ? inkOn(team.colour) : "var(--ink)"}
      >
        {initials}
      </text>
      <path
        d={PLATE}
        fill="none"
        strokeWidth="1.6"
        className="crest__keyline"
        style={{ stroke: `color-mix(in srgb, ${fill} 55%, var(--ink))` }}
        transform="translate(20 20) scale(.8) translate(-20 -20)"
      />
    </svg>
  );
}
