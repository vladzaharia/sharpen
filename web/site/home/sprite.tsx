import {
  ArrowUp,
  Beer,
  Calendar,
  Check,
  CircleAlert,
  CircleHelp,
  Clock,
  ConciergeBell,
  DoorOpen,
  Elevator,
  GlassWater,
  Hash,
  HockeyStick,
  IceSkate,
  Image,
  ListOrdered,
  type LucideIcon,
  MapPin,
  Maximize,
  Menu,
  MessageCircle,
  Minus,
  Monitor,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Share2,
  Shirt,
  Smartphone,
  StairsArrowUpRight,
  Users,
  Utensils,
  WifiOff,
  X,
} from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { sweaterKit } from "../../../packages/ui/src/ice.ts";
import { Cloth, Sweater } from "../../../packages/ui/src/sweater.tsx";
import { downloadLinks } from "../../download-links.ts";

export const icons: Record<string, LucideIcon> = {
  "arrow-up": ArrowUp,
  beer: Beer,
  calendar: Calendar,
  check: Check,
  "circle-alert": CircleAlert,
  "circle-help": CircleHelp,
  clock: Clock,
  "concierge-bell": ConciergeBell,
  "door-open": DoorOpen,
  elevator: Elevator,
  "glass-water": GlassWater,
  hash: Hash,
  "hockey-stick": HockeyStick,
  "ice-skate": IceSkate,
  image: Image,
  "list-ordered": ListOrdered,
  "map-pin": MapPin,
  maximize: Maximize,
  menu: Menu,
  "message-circle": MessageCircle,
  minus: Minus,
  monitor: Monitor,
  pause: Pause,
  play: Play,
  plus: Plus,
  "rotate-ccw": RotateCcw,
  "share-2": Share2,
  shirt: Shirt,
  "stairs-arrow-up-right": StairsArrowUpRight,
  users: Users,
  utensils: Utensils,
  "wifi-off": WifiOff,
  x: X,
};

const inside = (markup: string) =>
  markup.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>[\s\S]*$/, "");

export const icon = (name: string) => {
  const Icon = icons[name];
  if (!Icon) throw new Error(`No icon called ${name}`);
  return `<g id="i-${name}">${inside(renderToStaticMarkup(<Icon />))}</g>`;
};

/** The two teams of the page. Both are invented. */
const kits = {
  "ice-owls-dark": {
    body: "#12304f",
    yoke: "#0b1f36",
    stripe: "#7fd6f7",
    line: "#ffffff",
    number: "#ffffff",
    rim: "#0b1f36",
  },
  "ice-owls-light": {
    body: "#f1f6f8",
    yoke: "#7fd6f7",
    stripe: "#12304f",
    line: "#7fd6f7",
    number: "#12304f",
    rim: "#ffffff",
  },
  "northshore-light": {
    body: "#f3f6f3",
    yoke: "#0f6a4a",
    stripe: "#0f6a4a",
    line: "#ffc94a",
    number: "#0f6a4a",
    rim: "#ffffff",
  },
};
export type Kit = keyof typeof kits;

export const cloths = () =>
  (Object.keys(kits) as Kit[])
    .map(
      (name) =>
        `<g id="cloth-${name}">${inside(
          renderToStaticMarkup(
            <svg aria-hidden="true">
              <Cloth kit={kits[name]} />
            </svg>,
            { identifierPrefix: name },
          ),
        )}</g>`,
    )
    .join("");

/** The back of one sweater, without its frame. An outline is only its seams. */
export function sweater(kit: Kit, number: string, name = "", whole = false) {
  const colors = { primary: "#12304f", secondary: "#7fd6f7" };
  const drawn = inside(
    renderToStaticMarkup(
      <Sweater
        number={number}
        name={name}
        colors={colors}
        cloth={whole ? undefined : `cloth-${kit}`}
      />,
      { identifierPrefix: `${kit}-${number}-` },
    ),
  );
  if (whole) {
    // Lu's place on the rail: the seams and the name, with nothing sewn in.
    const [sleeve, body] = drawn.match(/<path[^>]*__seam[^>]*><\/path>/g) ?? [];
    if (!body) throw new Error("The sweater has lost its seams");
    return `${sleeve}<g transform="translate(200 0) scale(-1 1)">${sleeve}</g>${body}${drawn.match(/<text[^>]*>[^<]*[a-z][^<]*<\/text>/i)?.[0]}`;
  }
  const from = sweaterKit(colors);
  const to = kits[kit];
  return drawn
    .replaceAll(`stroke="${from.rim}"`, `stroke="${to.rim}"`)
    .replaceAll(`fill="${from.stripe}"`, `fill="${to.stripe}"`)
    .replaceAll(`fill="${from.number}"`, `fill="${to.number}"`);
}

/** The three ways to an app in one row: short words, and a phone for the
 * iPhone. The full words stay the name of each link. */
export const downloads = (app: "player" | "gameday") => {
  const drawn = renderToStaticMarkup(
    downloadLinks(app, {
      button: "btn",
      stores: false,
      // The Worker leads each path of this page to its own host.
      at: (path) => path,
      outside: (place) => ({
        "data-out": place,
        "data-needs": "signal",
        "data-why": "The download needs a signal",
      }),
    }),
  );
  const row = drawn
    .replace(
      /<svg[^>]*platform-mark--ios.*?<\/svg>/,
      renderToStaticMarkup(
        <Smartphone
          className="platform-mark platform-mark--ios"
          size="1.4em"
          aria-hidden
        />,
      ),
    )
    .replace("<span>Open in browser</span>", "<span>Browser</span>");
  if (!row.includes("lucide-smartphone") || !row.includes("<span>Browser<"))
    throw new Error("The download buttons have changed");
  return row;
};
