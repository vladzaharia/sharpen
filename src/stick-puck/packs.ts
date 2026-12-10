import type { Pack, PackId, Rink, SessionKind, SourceConfig } from "./types";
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

export const SEATTLE: Pack = {
  id: "seattle",
  name: "Seattle",
  timeZone: "America/Los_Angeles",
  rinks,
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
