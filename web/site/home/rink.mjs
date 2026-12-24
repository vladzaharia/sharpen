import {
  ICE_OWLS,
  NORTHSHORE,
  player,
  SUB_GOALIES,
} from "../../../src/review/cast.ts";
import { $, $$ } from "./dom.mjs";

const owl = (name) => player(ICE_OWLS, name).number;
const them = (name) => player(NORTHSHORE, name).number;
// Who skates each route. Gaffney is in the net after Goldberg drops out.
const C = owl("Hollander");
const LW = owl("Dunlop");
const RW = owl("Shoresy");
const LD = owl("Dolo");
const RD = owl("Hitch");
const G = player(SUB_GOALIES, "Gaffney").number;

// One play on a rink, drawn from above with sweaters. Feet on a rink of 200 by
// 85; the Ice Owls attack to the right. Between two marks a skater glides and
// a puck goes straight.
const PLAYS = {
  faceoff: {
    long: 6200,
    view: [22, 178],
    us: {
      [C]: [
        [0, 97, 42.5],
        [1000, 97, 42.5],
        [1700, 92, 40],
        [3400, 122, 37],
        [6200, 160, 40],
      ],
      [LW]: [
        [0, 96, 20],
        [1300, 96, 20],
        [3400, 121, 17],
        [6200, 169, 21],
      ],
      [RW]: [
        [0, 96, 65],
        [1300, 96, 65],
        [3300, 122, 66],
        [4400, 145, 65],
        [6200, 157, 63],
      ],
      [LD]: [
        [0, 78, 33],
        [1500, 77, 38],
        [2300, 80, 46],
        [6200, 118, 32],
      ],
      [RD]: [
        [0, 78, 54],
        [2300, 82, 58],
        [6200, 122, 58],
      ],
      [G]: [
        [0, 24, 42.5],
        [6200, 33, 42.5],
      ],
    },
    them: {
      [them("Rozanov")]: [
        [0, 103, 42.5],
        [1000, 103, 42.5],
        [3000, 108, 46],
        [6200, 145, 47],
      ],
      [them("Haas")]: [
        [0, 104, 20],
        [1500, 104, 20],
        [6200, 148, 26],
      ],
      [them("Hunter")]: [
        [0, 104, 65],
        [1700, 102, 64],
        [3200, 112, 58],
        [6200, 139, 60],
      ],
      [them("Boiziau")]: [
        [0, 128, 31],
        [2600, 134, 34],
        [6200, 173, 33],
      ],
      [them("Dykstra")]: [
        [0, 128, 55],
        [2600, 138, 58],
        [6200, 173, 57],
      ],
      [them("Hayes")]: [
        [0, 186, 42.5],
        [2850, 185.5, 43],
        [4400, 184.5, 46],
        [6200, 185, 45.5],
      ],
    },
    puck: [
      [0, 100, 42.5, 0],
      [700, 100, 42.5, 0],
      [1000, 100, 42.5, 1],
      [1750, 79, 42, 1],
      [2350, 84, 48, 1],
      [3300, 124, 68.5, 1],
      [4400, 149, 67.5, 1],
      [6200, 161, 65, 1],
    ],
  },
  rink: {
    long: 4600,
    view: [96, 200],
    goal: 2550,
    us: {
      [C]: [
        [0, 150, 38],
        [1500, 168, 41],
        [2550, 175, 41],
        [4600, 180, 25],
      ],
      [LW]: [
        [0, 156, 22],
        [2550, 170, 22],
        [4600, 170, 18],
      ],
      [RW]: [
        [0, 154, 64],
        [1500, 170, 62],
        [2550, 172, 58],
        [4600, 172, 32],
      ],
      [LD]: [
        [0, 128, 32],
        [4600, 138, 36],
      ],
      [RD]: [
        [0, 128, 56],
        [4600, 138, 55],
      ],
    },
    them: {
      [them("Rozanov")]: [
        [0, 144, 47],
        [4600, 160, 50],
      ],
      [them("Haas")]: [
        [0, 134, 24],
        [4600, 152, 27],
      ],
      [them("Hunter")]: [
        [0, 136, 66],
        [4600, 154, 66],
      ],
      [them("Boiziau")]: [
        [0, 163, 33],
        [1600, 173, 31],
        [4600, 186, 33],
      ],
      [them("Dykstra")]: [
        [0, 166, 54],
        [1500, 175, 55],
        [4600, 176, 58],
      ],
      [them("Hayes")]: [
        [0, 186, 43],
        [1500, 185.5, 46],
        [2300, 185.5, 44],
        [2700, 185.5, 48],
        [4600, 186, 47],
      ],
    },
    puck: [
      [0, 158, 65, 1],
      [1500, 173.5, 63, 1],
      [2050, 178, 43, 1],
      [2550, 190.5, 40.5, 1],
      [4600, 190.5, 40.5, 1],
    ],
  },
};
const ease = (u) => u * u * (3 - 2 * u);
const at = (track, t, straight) => {
  const i = track.findIndex((k) => k[0] > t);
  if (i === 0) return track[0];
  if (i < 0) return track.at(-1);
  const [a, b] = [track[i - 1], track[i]],
    u = (t - a[0]) / (b[0] - a[0]),
    v = straight ? u : ease(u);
  return [t, a[1] + (b[1] - a[1]) * v, a[2] + (b[2] - a[2]) * v, a[3] ?? 1];
};

/** The sweaters and the puck stand in the page where the play ends. */
export function rink(box, name) {
  const play = PLAYS[name];
  const sheet = $(".h-rink__sheet", box);
  const men = $$(".h-rink__man", sheet).map((element) => [
    element,
    play[element.dataset.team === "ice-owls" ? "us" : "them"][
      $("s-sweater", element).getAttribute("n")
    ],
  ]);
  const puck = $(".h-rink__puck", sheet);
  let shown = play.long;
  const draw = (t) => {
    shown = t;
    const width = sheet.offsetWidth;
    const height = sheet.offsetHeight;
    // From where the page has them, so nothing is laid out again.
    const away = (track, x, y) => {
      const [, atX, atY] = track.at(-1);
      return [((x - atX) / 200) * width, ((y - atY) / 85) * height];
    };
    for (const [element, track] of men) {
      const [, x, y] = at(track, t);
      const [right, down] = away(track, x, y);
      element.style.translate = `calc(${right}px - 50%) calc(${down}px - 50%)`;
    }
    const [, x, y, on] = at(play.puck, t, true);
    const [right, down] = away(play.puck, x, y);
    puck.style.translate = `${right}px ${down}px`;
    puck.style.opacity = on;
    // Wide, the whole sheet is there. On a phone the camera follows the puck.
    const free = Math.max(0, width - box.clientWidth);
    const [low, high] = play.view;
    const want =
      (Math.min(high, Math.max(low, x + 6)) / 200) * width -
      box.clientWidth / 2;
    sheet.style.translate = `${-Math.min(free, Math.max(0, want))}px 0`;
    sheet.toggleAttribute("data-goal", !!play.goal && t >= play.goal);
  };
  new ResizeObserver(() => draw(shown)).observe(box);
  return { draw, puck, long: play.long, goal: play.goal };
}
