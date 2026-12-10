import { GROUP_NAMES } from "../copy";
import type {
  GroupRule,
  Pack,
  PackGroup,
  PackId,
  Rink,
  SessionKind,
  SourceConfig,
} from "./types";
import { SESSION_KINDS } from "./types";

const SNOKING = {
  adapter: "daysmart",
  company: "snoking",
  eventTypeId: "13",
} as const;
const SNOKING_LINK =
  "https://apps.daysmartrecreation.com/dash/x/#/online/snoking/calendar?event_type=13";

const SNOKING_DROP_IN = {
  adapter: "daysmart",
  company: "snoking",
  eventTypeId: "9",
} as const;
const SNOKING_DROP_IN_LINK =
  "https://apps.daysmartrecreation.com/dash/x/#/online/snoking/calendar?event_type=9";

const rinks: Rink[] = [
  {
    id: "kraken",
    name: "Kraken Community Iceplex",
    url: "https://apps.daysmartrecreation.com/dash/x/#/online/kraken/calendar",
    source: {
      adapter: "daysmart",
      company: "kraken",
      teamNameLike: "%Stick%Puck%",
    },
    dropIn: {
      adapter: "daysmart",
      company: "kraken",
      teamNameLike: "%Drop%",
      keepEventType: "k",
      needsRole: true,
    },
    surfaces: {
      "Starbucks Rink 1": "Rink 1",
      "Smartsheet Rink 2": "Rink 2",
      "VMFH Rink 3": "Rink 3",
    },
  },
  {
    id: "snoking-kirkland",
    name: "Sno-King Kirkland",
    url: SNOKING_LINK,
    source: { ...SNOKING, facilityId: 1 },
    dropIn: { ...SNOKING_DROP_IN, facilityId: 1 },
    dropInUrl: SNOKING_DROP_IN_LINK,
  },
  {
    id: "snoking-renton",
    name: "Sno-King Renton",
    url: SNOKING_LINK,
    source: { ...SNOKING, facilityId: 2 },
    dropIn: { ...SNOKING_DROP_IN, facilityId: 2 },
    dropInUrl: SNOKING_DROP_IN_LINK,
    surfaces: {
      "Renton Large Ice": "Large Ice",
      "Renton Small Ice": "Small Ice",
    },
  },
  {
    id: "snoking-snoqualmie",
    name: "Sno-King Snoqualmie",
    url: SNOKING_LINK,
    source: { ...SNOKING, facilityId: 3 },
    dropIn: { ...SNOKING_DROP_IN, facilityId: 3 },
    dropInUrl: SNOKING_DROP_IN_LINK,
  },
  {
    id: "olympicview",
    name: "Olympicview Arena",
    url: "https://app.rectimes.com/ova/cat/ova",
    source: { adapter: "rectimes", facility: "ova", venueId: 1145 },
    dropIn: { adapter: "rectimes", facility: "ova", venueId: 1145 },
  },
  {
    id: "lynnwood",
    name: "Lynnwood Ice Center",
    url: "https://app.rectimes.com/ova/cat/lic",
    source: { adapter: "rectimes", facility: "ova", venueId: 1146 },
    dropIn: { adapter: "rectimes", facility: "ova", venueId: 1146 },
  },
  {
    id: "everett",
    name: "Everett Community Ice Rink",
    url: "https://schedule.bondsports.co/schedule/everett-community-ice-rink?layout=list",
    source: { adapter: "bond", slug: "everett-community-ice-rink" },
    dropIn: { adapter: "bond", slug: "everett-community-ice-rink" },
  },
];

const INVITE_ONLY = /invite[- ]only/i;
const FEMALE = /\b(female|women(['’]?s)?|girls?|ladies)\b/i;
const YOUTH =
  /\b(youth|ltp|famil(y|ies)|sjha|kids?)\b|\b\d{1,2}\s*(and|&)\s*under\b|\bu\d{1,2}\b|\b\d{1,2}u\b|\bunder\s*\d{1,2}\b/i;
const AGE_PLUS = /\b(\d{2})\s*\+/g;
const AGE_OVER = /\b\d{2}\s*(and|&)\s*(over|older|up)\b/i;
const SKILLS = /\bskills?\b/i;
const older = (title: string) =>
  [...title.matchAll(AGE_PLUS)].some((m) => m[1] !== "18") ||
  AGE_OVER.test(title);

const SEATTLE_GROUPS: PackGroup[] = [
  {
    kind: "stick-puck",
    group: "youth-family",
    name: GROUP_NAMES["youth-family"],
  },
  { kind: "stick-puck", group: "female", name: GROUP_NAMES.female },
  { kind: "drop-in", group: "45-plus", name: GROUP_NAMES["45-plus"] },
  { kind: "drop-in", group: "invite-only", name: GROUP_NAMES["invite-only"] },
  { kind: "drop-in", group: "skills", name: GROUP_NAMES.skills },
  { kind: "drop-in", group: "female", name: GROUP_NAMES.female },
  { kind: "drop-in", group: "youth", name: GROUP_NAMES.youth },
];

/** First rule wins. An age-limited invite-only drop-in is "45 and over"; other invite-only wins over the rest. */
const SEATTLE_RULES: GroupRule[] = [
  {
    kind: "drop-in",
    group: "45-plus",
    test: (title, flags) =>
      (INVITE_ONLY.test(title) || !!flags?.inviteOnly) && older(title),
  },
  {
    kind: "drop-in",
    group: "invite-only",
    test: (title, flags) => INVITE_ONLY.test(title) || !!flags?.inviteOnly,
  },
  { kind: "stick-puck", group: "female", test: (t) => FEMALE.test(t) },
  { kind: "drop-in", group: "female", test: (t) => FEMALE.test(t) },
  { kind: "stick-puck", group: "youth-family", test: (t) => YOUTH.test(t) },
  { kind: "drop-in", group: "youth", test: (t) => YOUTH.test(t) },
  { kind: "drop-in", group: "45-plus", test: older },
  { kind: "drop-in", group: "skills", test: (t) => SKILLS.test(t) },
];

export const SEATTLE: Pack = {
  id: "seattle",
  name: "Seattle",
  timeZone: "America/Los_Angeles",
  rinks,
  groups: SEATTLE_GROUPS,
  rules: SEATTLE_RULES,
  never: {
    // Stick and Puck keeps every title it kept before groups existed.
    "stick-puck": [],
    "drop-in": [
      /sub\s*goalie/i,
      /\bdbhl\b/i,
      /\b(freestyle|aspire|ice dance|figure|learn to skate|lts)\b/i,
    ],
  },
};

export const PACKS: Record<PackId, Pack> = { seattle: SEATTLE };

export function packOf(id: unknown): Pack | undefined {
  return typeof id === "string" && Object.hasOwn(PACKS, id)
    ? PACKS[id as PackId]
    : undefined;
}

/** The rink's source for a kind; undefined when it lists none. */
export const rinkSource = (
  rink: Rink,
  kind: SessionKind,
): SourceConfig | undefined => (kind === "drop-in" ? rink.dropIn : rink.source);

/** The kinds a rink lists, in SESSION_KINDS order. */
export const rinkKinds = (rink: Rink): SessionKind[] =>
  SESSION_KINDS.filter((kind) => rinkSource(rink, kind));

/** A pack group's key: the switch's stored form. */
export const groupKey = (group: PackGroup) => `${group.kind}:${group.group}`;

/** What a pack calls a group of a kind; none for a name carried by the session or a group it does not declare. */
export const groupWords = (
  pack: Pack,
  kind: SessionKind,
  group: string,
): string | undefined =>
  pack.groups.find((g) => g.kind === kind && g.group === group)?.name;
