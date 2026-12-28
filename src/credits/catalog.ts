import { KIND_NAMES } from "../copy";
import { monthAndYear } from "../core/game-clock";

/** Only the product price is shared with members. Provider rates and actual
 * charges stay in the operator report, even when a review is unsuccessful. */
export const plans = {
  regular: { name: "Regular", team: 300, player: 30 },
  none: { name: "No Credit", team: 0, player: 0 },
} as const;
export type CreditPlan = keyof typeof plans;
export const CREDITS_NAME = "Credits";
export const MAX_GRANT = 1_000_000;

// One unit per game or session. A cached upgrade pays just the difference.
export const features = {
  game: { name: "Game analysis", credits: 15 },
  goalie: { name: "Goalie video", credits: 1 },
  scrimmage: { name: "Scrimmage", credits: 4 },
  practice: { name: "Team practice", credits: 6 },
  skills: { name: "Skill reps", credits: 3 },
  stickPuck: { name: KIND_NAMES["stick-puck"], credits: 6 },
  dropIn: { name: KIND_NAMES["drop-in"], credits: 15 },
  quick: { name: "Quick scouting", credits: 0 },
  basic: { name: "Basic scouting", credits: 3 },
  deep: { name: "Deep scouting", credits: 7 },
} as const;
export type CreditFeature = keyof typeof features;

const goalieMinutes = 5;
export function goalieVideoCredits(seconds: number) {
  return Math.ceil(seconds / (goalieMinutes * 60)) * features.goalie.credits;
}
export type CreditBalance = {
  plan: CreditPlan;
  month: string;
  included: number;
  used: number;
  reserved: number;
  grantBalance: number;
  available: number;
};
export type CreditEntry = {
  id: number;
  at: number;
  amount: number;
  feature: CreditFeature | null;
  state: "granted" | "reserved" | "used" | "released";
};
export const entryStates = {
  granted: "Granted",
  reserved: "Reserved",
  used: "Used",
  released: "Returned",
} as const;
export function entryName(entry: CreditEntry) {
  return entry.feature ? features[entry.feature].name : "Credit grant";
}
export function entryAmount(entry: CreditEntry) {
  return `${entryStates[entry.state]} ${creditWords(entry.amount)}`;
}

export type CreditTotals = { used: number; reserved: number; granted: number };

export function monthlyActivity({ used, reserved, granted }: CreditTotals) {
  return [
    `${creditWords(used)} used`,
    reserved && `${reserved.toLocaleString("en-US")} reserved`,
    granted && `${granted.toLocaleString("en-US")} granted`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** A team's purse for the office: no entry, no time and no person. */
export type TeamCredits = {
  balance: CreditBalance;
  /** What was used this month, by kind; `count` is how often. */
  kinds: { feature: CreditFeature; used: number; count: number }[];
};

export type CreditStatement = {
  summary: CreditTotals;
  balance: CreditBalance;
  months: string[];
  month: string;
  entries: CreditEntry[];
  more: boolean;
  /** Only a Captain or Alternate of a team with Hone+ reads it. */
  filmAuto?: boolean;
};

export type CreditGrant = {
  teamId: string;
  userId: string | null;
  amount: number;
  requestId: string;
};

export function creditWords(amount: number, payer?: "team" | "player") {
  const qualifier =
    payer === "team" ? "team " : payer === "player" ? "personal " : "";
  return `${amount.toLocaleString("en-US")} ${qualifier}${amount === 1 ? "credit" : "credits"}`;
}

/** What the switch for automatic film costs, beside it. */
export const filmAutoCost = () =>
  `${features.game.credits} team credits a game, ${features.scrimmage.credits} a scrimmage`;

export function creditRate(feature: CreditFeature, payer?: "team" | "player") {
  const { credits } = features[feature];
  if (!credits) return "Free";
  const price = creditWords(credits, payer);
  if (feature === "goalie") return `${price} per ${goalieMinutes} min`;
  if (feature === "basic" || feature === "deep") return `${price} per game`;
  return price;
}

export const creditMonthName = (month: string) => monthAndYear(`${month}-01`);
