/** Only the product price is shared with members. Provider rates and actual
 * charges stay in the operator report, even when a review is unsuccessful. */
export const plans = {
  regular: { name: "Regular", team: 300, player: 30 },
  none: { name: "No Credit", team: 0, player: 0 },
} as const;
export type CreditPlan = keyof typeof plans;
export const EXTRA_USAGE = "Extra Usage";
export const MAX_GRANT = 1_000_000;

// One unit per game or session. A cached upgrade pays just the difference.
export const features = {
  game: { name: "Game analysis", credits: 15 },
  goalie: { name: "Goalie video", credits: 1 },
  scrimmage: { name: "Scrimmage", credits: 4 },
  practice: { name: "Team practice", credits: 6 },
  skills: { name: "Skills review", credits: 3 },
  stickPuck: { name: "Stick & Puck", credits: 6 },
  dropIn: { name: "Drop-in", credits: 15 },
  quick: { name: "Quick scouting", credits: 0 },
  basic: { name: "Basic scouting", credits: 3 },
  deep: { name: "Deep scouting", credits: 7 },
} as const;
export type CreditFeature = keyof typeof features;

export function goalieVideoCredits(seconds: number) {
  return Math.ceil(seconds / (5 * 60)) * features.goalie.credits;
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

export type CreditStatement = {
  balance: CreditBalance;
  months: string[];
  month: string;
  entries: CreditEntry[];
  more: boolean;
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

export const creditMonthName = (month: string) =>
  new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00Z`));
