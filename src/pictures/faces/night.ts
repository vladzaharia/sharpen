import {
  AMBER,
  band,
  contrast,
  escapeXml,
  field,
  figures,
  fill,
  HEIGHT,
  INK,
  mix,
  paint,
  SNOW,
  sign,
  split,
  stub,
  ticket,
  torn,
  WHITE,
  WIDTH,
  words,
  writable,
} from "../draw";
import type { Announced } from "./announced";
import { net } from "./net";
import { emptySweater, type Kit, sweater, sweaterRim } from "./sweater";

export type Night = Announced & {
  /** What the strip says: "Tonight", or "Today" for a game in daylight. */
  word?: string;
  /** The jersey, where it is known. */
  kit?: Kit;
  seat?: "goalie" | "skater";
  place?: string;
  /** On the ask to one person: `word` stands across the face and the empty sweater is theirs. */
  asked?: boolean;
  who?: string;
  number?: string;
  room?: string;
  dressed?: string;
};

const svg = (drawn: string, alt: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${drawn}</svg>`;

/** The puck drop across the face, cut by the strip with its word and the other club's sign. */
function drop(game: Night, word: string, w: number, right: number) {
  const u = paint(game.us);
  return (
    field(u.deep) +
    band(230, 900, u.field) +
    split(figures(game.time), u.onDeep, u.ink, { w }) +
    words(word, 26, 252, 40, game.them ? right - 42 : 480, INK, { wide: 88 }) +
    (game.them ? sign(game.them, right, 144, 112) : "")
  );
}

/** The game of tonight: the puck drop as large as the ticket lets it. */
export function time(game: Night, alt: string) {
  const u = paint(game.us);
  return svg(
    ticket(
      drop(game, writable(game.word) || "Tonight", 496, 412),
      stub(game, u.deep, u.onDeep),
    ),
    alt,
  );
}

/** The puck was dropped: the same ticket, torn, with its stub beside it. */
export function started(game: Night, alt: string) {
  const u = paint(game.us);
  return svg(
    torn(drop(game, "Started", 470, 386), stub(game, u.deep, u.onDeep)),
    alt,
  );
}

const LEFT = { x: 26, w: 124 };

/** Somebody is missing: nobody in the net, cut out of the paper, or a sweater nobody wears. */
export function hole(game: Night, alt: string) {
  const goalie = game.seat !== "skater";
  const pale = mix(AMBER, WHITE, 0.42);
  if (game.asked) {
    // Theirs to fill: in front of the net for a goalie, and no hour, which the message says.
    const body = goalie
      ? net(153, 131, 266, INK, 4) +
        emptySweater(210, 158, 246, pale, INK, "You")
      : emptySweater(173, 91, 316, pale, INK, "You");
    return svg(
      ticket(
        field(AMBER) +
          words(writable(game.word), 26, 122, 60, 500, INK, { wide: 92 }) +
          body +
          sign(game.us, 20, 280, 108),
        stub(game, INK, AMBER),
        goalie
          ? net(153, 131, 266, "#000") +
              emptySweater(210, 158, 246, WHITE, WHITE)
          : "",
      ),
      alt,
    );
  }
  const body = goalie
    ? net(170, 140, 254, INK, 4)
    : emptySweater(178, 92, 312, pale, INK, game.place);
  return svg(
    ticket(
      field(AMBER) +
        words(goalie ? "No goalie" : "1 short", 26, 122, 62, 390, INK, {
          wide: 100,
        }) +
        body +
        sign(game.us, LEFT.x + 2, 190, 120) +
        fill(figures(game.time), LEFT.x, 384, 46, LEFT.w, INK, { max: 100 }),
      stub(game, INK, AMBER),
      goalie ? net(170, 140, 254, "#000") : "",
    ),
    alt,
  );
}

/** Somebody said yes: their sweater, a goalie's in front of the net. */
export function filled(game: Night, alt: string) {
  const u = paint(game.us);
  const goalie = game.seat !== "skater";
  // A cord of the net has to show on the club's colour.
  const cord = contrast(u.field, u.deep) >= 2.5 ? u.deep : u.ink;
  const worn = { kit: game.kit, who: game.who, number: game.number };
  const who = writable(game.who) || (goalie ? "Goalie" : "Skater");
  return svg(
    ticket(
      field(u.field) +
        words(`${who} is in`, 26, 122, 62, 490, u.ink, { wide: 100 }) +
        (goalie
          ? net(170, 140, 254, cord) +
            sweaterRim(220, 158, 242, u.field, 7) +
            sweater("s", game.us, worn, 220, 158, 242)
          : sweater("s", game.us, worn, 178, 92, 312)) +
        sign(game.us, LEFT.x + 2, 190, 120) +
        fill(figures(game.time), LEFT.x, 384, 46, LEFT.w, u.ink, { max: 100 }),
      stub(game, u.deep, u.onDeep),
    ),
    alt,
  );
}

/** "3" and "Room 3" are one room; a name stays as the rink writes it. */
export function roomName(room: string): { head: string; mark?: string } {
  const said = /room|rink|suite|locker/i.test(room)
    ? room
    : /^(\d{1,3}\p{L}?|\p{L})$/u.test(room)
      ? `Room ${room}`
      : room;
  const [, head, mark] =
    said.match(/^(.+?)[\s#]+(\d{1,3}\p{L}?|\p{L})$/u) ?? [];
  const first = (text: string) =>
    text.slice(0, 1).toUpperCase() + text.slice(1);
  return head && mark ? { head: first(head), mark } : { head: first(said) };
}

/** The sign on the locker room's door, with the jersey to put on. */
export function room(game: Night, alt: string) {
  const u = paint(game.us);
  const said = writable(game.room);
  const { head, mark } = roomName(said);
  const parts = head.split(" ");
  const half = Math.ceil(parts.length / 2);
  const left = !said
    ? words("Room", 26, 92, 58, 196, INK) +
      // A name in letters we have not is known, only not drawn.
      (game.room?.trim() ? [] : ["The rink", "has not", "said"])
        .map((part, i) => words(part, 26, 166 + i * 60, 42, 196, INK))
        .join("")
    : mark
      ? words(head, 26, 92, 58, 196, INK) +
        fill(mark, 26, 322, 206, 190, INK, { max: 110 })
      : words(parts.slice(0, half).join(" "), 26, 176, 66, 196, INK) +
        words(parts.slice(half).join(" "), 26, 268, 66, 196, INK);
  return svg(
    ticket(
      field(SNOW) +
        left +
        (game.kit
          ? sweater("s", game.us, { kit: game.kit, front: true }, 226, 4, 316)
          : sign(game.us, 284, 62, 220)) +
        band(338, 900, INK) +
        words(
          game.dressed
            ? `Dressed by ${game.dressed}`
            : `Puck drop ${figures(game.time)}`,
          26,
          396,
          38,
          500,
          SNOW,
          { wide: 82 },
        ),
      stub(game, u.deep, u.onDeep),
    ),
    alt,
  );
}
