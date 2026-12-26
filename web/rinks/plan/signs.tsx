import {
  Accessibility,
  Armchair,
  ArrowUpDown,
  BadgeCheck,
  Banknote,
  Bike,
  BookOpen,
  BriefcaseMedical,
  Building2,
  BusFront,
  CalendarDays,
  Car,
  ClipboardList,
  Clock3,
  Coffee,
  ConciergeBell,
  Copy,
  CreditCard,
  DoorClosed,
  DoorOpen,
  Dumbbell,
  Elevator,
  Footprints,
  GlassWater,
  Headphones,
  Hospital,
  IceSkate,
  type LucideIcon,
  Map as MapIcon,
  MapPin,
  Moon,
  Navigation,
  PackageSearch,
  Phone,
  Route,
  Search,
  Share,
  Shirt,
  ShoppingBag,
  Snowflake,
  SquareParking,
  TrainFront,
  Tv,
  Undo2,
  Users,
  Utensils,
} from "lucide-react";
import type { ReactNode } from "react";
import type { PinIcon } from "../maps/symbols";

const Glyph = ({ children }: { children: ReactNode }) => (
  <svg
    aria-hidden="true"
    focusable="false"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2.2}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {children}
  </svg>
);
/** What the icon set lacks, on its grid. */
const Restroom = () => (
  <Glyph>
    <circle cx="6" cy="4.5" r="1.5" />
    <path d="M3.5 14.5V10A1.5 1.5 0 0 1 5 8.5h2A1.5 1.5 0 0 1 8.5 10v4.5" />
    <path d="M6 13v8M12 3v18M18 16v5" />
    <circle cx="18" cy="4.5" r="1.5" />
    <path d="M18 8.5 15 16h6z" />
  </Glyph>
);
const Scoreboard = () => (
  <Glyph>
    <path d="M8 2v4M16 2v4M12 11h.01M12 15h.01" />
    <rect x="2" y="6" width="20" height="14" rx="2" />
    <rect x="5" y="10" width="4" height="6" rx="1" />
    <rect x="15" y="10" width="4" height="6" rx="1" />
  </Glyph>
);

const Puck = () => (
  <Glyph>
    <ellipse cx="12" cy="9" rx="10" ry="4" />
    <path d="M2 9v6c0 2.2 4.5 4 10 4s10-1.8 10-4V9" />
  </Glyph>
);

const Stone = () => (
  <Glyph>
    <path d="M2 14.5 7 10h15l-5 4.5ZM2 14.5V20h15v-5.5M17 20l5-4.5V10M9 6.5 7.5 4M13 6V2.5M17 6.5 18.5 4" />
  </Glyph>
);

const icon = (Icon: LucideIcon) => () => <Icon aria-hidden strokeWidth={2.2} />;
const drawn = {
  accessible: icon(Accessibility),
  aid: icon(BriefcaseMedical),
  atm: icon(Banknote),
  back: icon(Undo2),
  badge: icon(BadgeCheck),
  bike: icon(Bike),
  book: icon(BookOpen),
  building: icon(Building2),
  bus: icon(BusFront),
  calendar: icon(CalendarDays),
  car: icon(Car),
  card: icon(CreditCard),
  coffee: icon(Coffee),
  copy: icon(Copy),
  desk: icon(ConciergeBell),
  directions: icon(Navigation),
  door: icon(DoorOpen),
  find: icon(Search),
  hockey: Puck,
  hours: icon(Clock3),
  ice: icon(Snowflake),
  lift: icon(Elevator),
  list: icon(ClipboardList),
  lost: icon(PackageSearch),
  map: icon(MapIcon),
  medical: icon(Hospital),
  moon: icon(Moon),
  parking: icon(SquareParking),
  people: icon(Users),
  phone: icon(Phone),
  pin: icon(MapPin),
  restroom: Restroom,
  room: icon(DoorClosed),
  route: icon(Route),
  score: Scoreboard,
  sensory: icon(Headphones),
  seat: icon(Armchair),
  screen: icon(Tv),
  share: icon(Share),
  sharpening: Stone,
  shirt: icon(Shirt),
  shop: icon(ShoppingBag),
  skate: icon(IceSkate),
  swap: icon(ArrowUpDown),
  train: icon(TrainFront),
  training: icon(Dumbbell),
  utensils: icon(Utensils),
  walk: icon(Footprints),
  water: icon(GlassWater),
};
export type SignName = keyof typeof drawn;

export function RinkSign({ name }: { name: SignName }) {
  const Drawn = drawn[name];
  return <Drawn />;
}

/** The sign on a flag of a drawing. */
const flags: Record<PinIcon, SignName> = {
  Armchair: "seat",
  ArrowUpDown: "lift",
  Bike: "bike",
  Building2: "building",
  BusFront: "bus",
  Car: "car",
  Coffee: "coffee",
  CreditCard: "atm",
  DoorClosed: "room",
  DoorOpen: "door",
  Footprints: "walk",
  Info: "desk",
  ShoppingBag: "shop",
  SquareParking: "parking",
  Toilet: "restroom",
  TrainFront: "train",
  Tv: "screen",
  Users: "people",
  Utensils: "utensils",
};
export const flagSign = (id: string, name: PinIcon): SignName =>
  id === "score" ? "score" : flags[name];

/** The sign of a place inside, wherever its name stands. */
const places: Record<string, SignName> = {
  aid: "aid",
  atm: "atm",
  bench: "people",
  bleachers: "seat",
  cafe: "coffee",
  coffee: "coffee",
  corridor: "room",
  desk: "desk",
  dropoff: "car",
  grill: "utensils",
  hall: "people",
  lift: "lift",
  northLot: "parking",
  pavilion: "medical",
  pickup: "car",
  roomArea: "screen",
  score: "score",
  seats: "seat",
  shop: "shop",
  wc: "restroom",
  wc1: "restroom",
  wc2: "restroom",
  westLot: "parking",
};
export const placeSign = (id: string): SignName =>
  places[id] ??
  (/^r\d$/.test(id) ? "ice" : /^l\d+$/.test(id) ? "room" : "door");
