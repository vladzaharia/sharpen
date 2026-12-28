import {
  Activity,
  AlarmClock,
  ArrowUpDown,
  BadgeCheck,
  Ban,
  Beer,
  Bell,
  BellRing,
  Binoculars,
  BookMarked,
  Bookmark,
  BookOpen,
  BookOpenText,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  CalendarX,
  Car,
  ChartColumn,
  CircleDot,
  CircleQuestionMark,
  ClipboardCheck,
  ClipboardList,
  Coins,
  Compass,
  ContactRound,
  DoorOpen,
  Dumbbell,
  FileText,
  Film,
  Flag,
  Gauge,
  Gift,
  GlassWater,
  Globe,
  GraduationCap,
  Hash,
  History,
  IceSkate,
  Inbox,
  KeyRound,
  Layers,
  LayoutGrid,
  LayoutList,
  Link,
  ListChecks,
  LockKeyhole,
  type LucideIcon,
  Map as MapIcon,
  MapPin,
  Medal,
  Megaphone,
  MessageSquare,
  NotebookPen,
  Package,
  Palette,
  PartyPopper,
  Play,
  QrCode,
  RefreshCw,
  Route,
  Rows3,
  ScanLine,
  Search,
  Send,
  Server,
  Settings,
  Share2,
  Shield,
  ShieldHalf,
  Shirt,
  Shuffle,
  SlidersHorizontal,
  Smartphone,
  Star,
  Swords,
  Target,
  ThumbsUp,
  Ticket,
  TrafficCone,
  TrendingUp,
  Trophy,
  Tv,
  Upload,
  UserCheck,
  UserMinus,
  UserPlus,
  UserRound,
  Users,
  UserX,
  Utensils,
} from "lucide-react";
import { createContext, type ReactElement, useContext } from "react";
import { Crest, type CrestTeam, Plate } from "../../packages/ui/src";
import type { SignName } from "../../src/shell/directory";
import { type MEANINGS, type Meaning, signFor } from "./meanings";

const icons: Record<(typeof MEANINGS)[Meaning], LucideIcon> &
  Record<string, LucideIcon> = {
  "badge-check": BadgeCheck,
  "user-check": UserCheck,
  "user-minus": UserMinus,
  gift: Gift,
  "party-popper": PartyPopper,
  "layout-list": LayoutList,
  "book-marked": BookMarked,
  "calendar-range": CalendarRange,
  palette: Palette,
  shirt: Shirt,
  play: Play,
  bookmark: Bookmark,
  "contact-round": ContactRound,
  settings: Settings,
  "lock-keyhole": LockKeyhole,
  "alarm-clock": AlarmClock,
  "arrow-up-down": ArrowUpDown,
  ban: Ban,
  beer: Beer,
  bell: Bell,
  "bell-ring": BellRing,
  "book-open": BookOpen,
  "book-open-text": BookOpenText,
  "calendar-check": CalendarCheck,
  "calendar-clock": CalendarClock,
  "calendar-days": CalendarDays,
  "calendar-plus": CalendarPlus,
  "calendar-x": CalendarX,
  car: Car,
  "chart-column": ChartColumn,
  "circle-dot": CircleDot,
  "circle-help": CircleQuestionMark,
  "clipboard-check": ClipboardCheck,
  "clipboard-list": ClipboardList,
  coins: Coins,
  compass: Compass,
  "door-open": DoorOpen,
  dumbbell: Dumbbell,
  "file-text": FileText,
  film: Film,
  "thumbs-up": ThumbsUp,
  flag: Flag,
  "glass-water": GlassWater,
  globe: Globe,
  hash: Hash,
  history: History,
  "ice-skate": IceSkate,
  inbox: Inbox,
  "key-round": KeyRound,
  layers: Layers,
  "layout-grid": LayoutGrid,
  link: Link,
  "list-checks": ListChecks,
  map: MapIcon,
  "map-pin": MapPin,
  medal: Medal,
  "notebook-pen": NotebookPen,
  "traffic-cone": TrafficCone,
  megaphone: Megaphone,
  "message-square": MessageSquare,
  package: Package,
  "qr-code": QrCode,
  "refresh-cw": RefreshCw,
  route: Route,
  "rows-3": Rows3,
  "scan-line": ScanLine,
  search: Search,
  send: Send,
  server: Server,
  "share-2": Share2,
  shield: Shield,
  shuffle: Shuffle,
  "sliders-horizontal": SlidersHorizontal,
  smartphone: Smartphone,
  star: Star,
  swords: Swords,
  target: Target,
  ticket: Ticket,
  "trending-up": TrendingUp,
  trophy: Trophy,
  upload: Upload,
  "user-plus": UserPlus,
  "user-round": UserRound,
  "user-x": UserX,
  users: Users,
  utensils: Utensils,
  "graduation-cap": GraduationCap,
  binoculars: Binoculars,
  activity: Activity,
  tv: Tv,
  gauge: Gauge,
  "shield-half": ShieldHalf,
};
/** Drawn on the grid of the icons, for what they lack. */
const glyphs: Record<string, ReactElement> = {
  "goalie-mask": (
    <>
      <path d="M12 2C7 2 4 5.6 4 10.5c0 3 .8 5.5 2.5 8L9 22h6l2.5-3.5c1.7-2.5 2.5-5 2.5-8C20 5.6 17 2 12 2Z" />
      <path d="M7.5 9.5h9M8 13.5h8M10 17.5h4" />
    </>
  ),
  whistle: (
    <>
      <path d="M8.5 8H22v4.5l-7.6 1.7A6 6 0 1 1 8.5 8Z" />
      <path d="M14 8v3M8.5 14h.01M8.5 4.5V3M12.5 4.5 13.5 3M4.5 4.5 3.5 3" />
    </>
  ),
};

/** The teams that a `crest:` sign may name, by what stands behind the colon. */
export const SignTeams = createContext<ReadonlyMap<string, CrestTeam>>(
  new Map(),
);

/** The sign of a place. The words beside it speak. Icons and glyphs take their size from CSS. */
export function PlaceSign({
  sign,
  name,
  size = 30,
}: {
  sign: SignName;
  name: string;
  /** Pixels of a logo. */
  size?: number;
}) {
  const teams = useContext(SignTeams);
  const at = sign.indexOf(":");
  const kind = sign.slice(0, at);
  const value = sign.slice(at + 1);
  if (kind === "plate") return <Plate number={value} />;
  if (kind === "crest")
    return <Crest decorative size={size} team={teams.get(value) ?? { name }} />;
  const glyph = kind === "glyph" && glyphs[value];
  if (glyph)
    return (
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {glyph}
      </svg>
    );
  const found = icons[value];
  if (!found && import.meta.env.DEV) throw new Error(`No icon "${value}"`);
  const Icon = found ?? MapPin;
  return <Icon aria-hidden="true" />;
}

/** The one sign of a meaning, for a header, a row or a door. */
export const Sign = ({ of }: { of: Meaning }) => (
  <PlaceSign sign={signFor(of)} name="" />
);
