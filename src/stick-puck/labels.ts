import { GROUP_NAMES } from "../copy";
import { groupWords } from "./packs/index";
import type { Pack, Session, SessionPosting } from "./types";

/** Group switches decide which sessions a club sees. A public listing can
 * narrow a group, require an invitation or explicitly include more players. */
export function iceAudience(
  pack: Pack | undefined,
  s: {
    kind: Session["kind"];
    group?: Session["group"] | null;
    posting?: SessionPosting;
  },
) {
  const group = pack && s.group ? groupWords(pack, s.kind, s.group) : null;
  let audience = group;
  switch (s.posting?.audience) {
    case "invite-only":
      audience = GROUP_NAMES["invite-only"];
      break;
    case "women-nonbinary":
      audience = "Women, girls and nonbinary players";
      break;
    case "ltp-family":
      audience = s.posting.confirmAge
        ? `LTP family, age ${s.posting.confirmAge}? Check with the rink`
        : "LTP family";
      break;
  }
  const division = s.posting?.skaterDivision;
  return (
    [audience, division && `Skaters in Division ${division} or lower`]
      .filter(Boolean)
      .join(". ") || null
  );
}

export function postedGear(posting?: SessionPosting) {
  return [
    posting?.fullGear && "Full gear",
    posting?.bringPucks &&
      (posting.fullGear ? "bring your own pucks" : "Bring your own pucks"),
  ]
    .filter(Boolean)
    .join(", ");
}
