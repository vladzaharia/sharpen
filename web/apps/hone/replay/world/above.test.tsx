import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  type Head,
  type Loaded,
  type PartName,
  sentHead,
  unpackPart,
} from "../../../../../src/team/coaching/record/form";
import { openRecord } from "../../../../../src/team/coaching/record/judge";
import madeUp from "../../../../../test/fixtures/record/made-up.json";
import { camera as filmCamera } from "../lens";
import { Above, type AboveProps, leftOut } from "./above";
import { Beside, copyFilm } from "./beside";
import { filmView, ofRink, project } from "./camera";
import { looks } from "./load";
import {
  apart,
  ease,
  followed,
  note,
  playPart,
  type Skater,
  scene,
} from "./seen";

const head = sentHead(madeUp.head as unknown as Head);
const loaded: Loaded = {};
for (const [name, files] of Object.entries(madeUp.files)) {
  if (name === "answers") continue; // The page is never sent them.
  const minutes: Record<number, unknown> = {};
  for (const [n, text] of Object.entries(files))
    minutes[Number(n)] = await unpackPart(
      name as PartName,
      Uint8Array.from(atob(text as string), (c) => c.charCodeAt(0)).buffer,
      head,
    );
  loaded[name as PartName] = minutes;
}
const record = openRecord(head, loaded);
const look = looks(
  {
    head,
    paths: loaded.paths?.[0],
  },
  [
    [1, 18, 1, 0, 699, 99],
    [3, 44, 6, 0, 699, 60],
  ],
);
const props: AboveProps = {
  record,
  head,
  now: 20,
  playing: false,
  choose: () => {},
  look,
  figures: "all",
  moved: [],
  move: () => {},
};
// Wide enough that the part opened on holds both goalies too.
const wide = { w: 1400, h: 356 };
const draw = (more: Partial<AboveProps> = {}) =>
  renderToStaticMarkup(<Above size={wide} {...props} {...more} />);
const count = (markup: string, what: RegExp) =>
  [...markup.matchAll(new RegExp(what, "g"))].length;

describe("the view from above", () => {
  it("draws a sweater for everybody on the record, with its number", () => {
    const page = draw();
    expect(count(page, /data-s="/)).toBe(record.present(20).ids.length);
    expect(page).toContain(">18</text>");
    // Read, but not surely: still in full colour.
    expect(page).toContain('fill="#0b1013">44</text>');
    expect(count(page, /data-id="/)).toBe(record.present(20).ids.length);
  });

  it("draws the lines, dots and nets where the game's own rink has them", () => {
    const rink: typeof head.rink = {
      ...head.rink,
      length: 196,
      width: 98,
      goals: [
        [13, 49],
        [183, 49],
      ],
      blue: [71, 125],
      dots: [
        [33, 27],
        [33, 71],
        [76, 27],
        [76, 71],
        [98, 49],
        [120, 27],
        [120, 71],
        [163, 27],
        [163, 71],
      ],
    };
    const page = draw({ head: { ...head, rink } });
    expect(page).toContain('<rect width="196" height="98" rx="28"');
    expect(page).toContain('d="M71 0V98M125 0V98"');
    expect(page).toContain('d="M98 0V98"');
    expect(page).toMatch(/d="M13 4\.35\d*V93\.6\d*M183 4\.35\d*V93\.6\d*"/);
    for (const net of ["13 49) scale(1 1)", "183 49) scale(-1 1)"])
      expect(page).toContain(`translate(${net}`);
    // Four circles in the ends and the blue one in the middle, all round.
    for (const at of ["33 71", "33 27", "163 71", "163 27"])
      expect(page).toContain(`<g transform="translate(${at})"><circle r="15"`);
    expect(page).toContain('<circle cx="98" cy="49" r="15"');
    expect(count(page, /r="15"/)).toBe(5);
    expect(count(page, /<circle cx="(76|120)" cy="(27|71)" r="1"/)).toBe(4);
  });

  it("draws a side in the film's true color and writes on it by contrast", () => {
    const worn = { ...head, kits: { a: "#3c3653" } };
    const page = draw({
      head: worn,
      look: looks({ head: worn, paths: loaded.paths?.[0] }, [
        [1, 18, 1, 0, 699, 99],
      ]),
    });
    expect(page).toContain('fill="#3c3653"');
    expect(page).toContain('fill="#ffffff">18</text>');
  });

  it("lines a pale side in gray where nobody was seen, by the film's color", () => {
    const hollow = (color: number, kit?: string) => {
      const sides = { ...head.sides, a: color };
      const worn = { ...head, sides, ...(kit && { kits: { a: kit } }) };
      const rows: Parameters<typeof looks>[1] = [[1, 18, color, 0, 699, 99]];
      const page = draw({
        head: worn,
        look: looks({ head: worn, paths: loaded.paths?.[0] }, rows),
        now: 41.5,
      });
      return page.match(/stroke="(#\w+)"[^>]*data-hollow/)?.[1];
    };
    // Pale gray and pale yellow have other codes than white and would vanish.
    expect(hollow(3, "#d1d1d1")).toBe("#4a5560");
    expect(hollow(6, "#d6ca84")).toBe("#4a5560");
    expect(hollow(14, "#5190c0")).toBe("#5190c0");
    expect(hollow(1, "#3c3653")).toBe("#3c3653");
    expect(hollow(1)).toBe("#4a5560");
  });

  it("offers nothing to drag while the film plays", () => {
    expect(draw({ playing: true })).not.toContain("hone-world__grab");
  });

  it("opens on the play, and names the stage", () => {
    const size = { w: 800, h: 450 };
    const page = draw({ size });
    const scale = Number(page.match(/scale\(([\d.]+)\)/)?.[1]);
    expect(scale).toBeGreaterThan(size.h / 89 - 0.01);
    expect(page).toContain('aria-label="The rink from above"');
    expect(page).toMatch(/data-quiet="true".*Whole rink<\/button>/);
  });

  it("shows the whole rink where a low, wide stage nearly holds it", () => {
    const page = draw({ size: { w: 844, h: 284 } });
    const scale = Number(page.match(/scale\(([\d.]+)\)/)?.[1]);
    expect(scale * 85).toBeLessThan(284);
    expect(page).not.toContain("Whole rink");
  });

  it("draws a player hollow who was not seen", () => {
    const at = 41.5;
    expect(record.show(1, at)?.as).toBe("hollow");
    expect(draw({ now: at })).toContain('data-hollow="true"');
    expect(draw({ now: 20 })).not.toContain("data-hollow");
    expect(note({ skaters: [{ known: "hollow" }] } as never)).toBe(
      "Outline: not seen",
    );
  });

  it("counts who is on the ice and not drawn", () => {
    expect(record.show(1, 47)).toBeNull();
    expect(draw({ now: 47 })).toContain("1 hidden");
    expect(draw({ now: 20 })).not.toMatch(/\d hidden/);
  });

  it("marks the chosen player and draws his last six seconds", () => {
    const page = draw({ chosen: 1 });
    expect(page).toContain("data-chosen");
    expect(page).toContain("hone-world__trail");
  });

  it("shows speeds only while paused and only where figures allow", () => {
    const speeds = (more: Partial<AboveProps>) =>
      count(draw({ ours: "a", ...more }), /data-tag="mph"/);
    expect(speeds({})).toBeGreaterThan(1);
    // Never a speed while our side is not known, whatever figures allow.
    expect(speeds({ ours: null, figures: "all", mine: 1 })).toBe(0);
    expect(speeds({ playing: true })).toBe(0);
    expect(speeds({ figures: [] })).toBe(0);
    expect(speeds({ figures: [1] })).toBe(1);
    const own = scene({ ...props, ours: "a", mine: 1 }).tags;
    expect(own.every((tag) => look(tag.id, 20).side === "a")).toBe(true);
    expect(own.find((tag) => tag.id === 1)?.mine).toBe(true);
  });

  it("widens after a move until the player and the lines are whole", () => {
    const stage = { w: 390, h: 300 };
    // Down against the boards, far from where he was.
    const page = draw({ size: stage, moved: [{ id: 1, at: [12, 1] }] });
    const [, ox = 0, oy = 0, by = 0] = (
      page.match(/translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)/) ?? []
    ).map(Number);
    const inside = (x: number, y: number, room: number) => {
      const [px, py] = [ox + x * by, oy + y * by];
      expect(px).toBeGreaterThanOrEqual(room);
      expect(px).toBeLessThanOrEqual(stage.w - room);
      expect(py).toBeGreaterThanOrEqual(room);
      expect(py).toBeLessThanOrEqual(stage.h - room);
    };
    const found = scene({
      ...props,
      moved: [{ id: 1, at: [12, 1] }],
    });
    const him = found.skaters.find((one) => one.id === 1);
    expect(him).toBeDefined();
    if (him) inside(him.x, him.y, 16);
    expect(found.lanes.length).toBeGreaterThan(0);
    for (const lane of found.lanes)
      for (const end of [lane.from, lane.end]) inside(end[0], end[1], 0);
  });

  it("shows the outline, the feet and the lines after a move", () => {
    const moved = [{ id: 1, at: [40, 20] as [number, number] }];
    const page = draw({ moved });
    expect(page).toContain('data-ghost="1"');
    expect(page).toContain('data-tag="net"');
    expect(count(page, /data-tag="ft"/)).toBe(3);
    expect(page).toContain('data-open="');
    expect(page).not.toContain('data-tag="mph"');
    expect(page).toMatch(/Distance to the net: \d+ ft\./);
    // Nothing is measured while the film plays.
    expect(draw({ moved, playing: true })).not.toContain("data-tag");
  });

  it("draws nobody past the end of the record", () => {
    expect(draw({ now: 80 })).not.toContain("data-s=");
  });
});

// Frames as the page gives them: a phone, a tablet both ways, a computer.
const stages = [
  { w: 390, h: 270 },
  { w: 620, h: 560 },
  { w: 430, h: 330 },
  { w: 900, h: 480 },
];
/** The sweaters drawn wholly inside the picture, by their path. */
function inPicture(page: string, stage: { w: number; h: number }) {
  const [, ox = 0, oy = 0, ppf = 0] = (
    page.match(/translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)/) ?? []
  ).map(Number);
  return new Set(
    [
      ...page.matchAll(
        /translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)" data-s="(\d+)"/g,
      ),
    ]
      .filter(([, x, y, k]) => {
        const s = Number(k) * 50 * ppf;
        const [px, py] = [ox + Number(x) * ppf, oy + Number(y) * ppf];
        return (
          px - s / 2 >= 0 &&
          px + s / 2 <= stage.w &&
          py - s * 0.42 >= 0 &&
          py + s * 0.5 <= stage.h
        );
      })
      .map((found) => Number(found[4])),
  );
}

describe("nobody who matters is left outside", () => {
  it("holds whoever a line goes to, wherever the player is put", () => {
    let lines = 0;
    for (const stage of stages)
      for (const x of [8, 60, 100, 150, 192])
        for (const y of [3, 42, 82]) {
          const moved = [{ id: 1, at: [x, y] as [number, number] }];
          const shown = inPicture(draw({ size: stage, moved }), stage);
          for (const lane of scene({ ...props, moved }).lanes) {
            lines++;
            expect(shown, `${stage.w}x${stage.h} at ${x},${y}`).toContain(
              lane.to,
            );
          }
        }
    expect(lines).toBeGreaterThan(0);
  });

  it("holds every line from end to end after a move of 12 ft", () => {
    const wrong: string[] = [];
    let ends = 0;
    const by = [0, 45, 90, 135, 180, 225, 270, 315];
    for (const now of [5, 33]) {
      const here = scene({ ...props, now }).skaters.filter(
        (one) => one.look.kind !== "official",
      );
      for (const one of here)
        for (const turn of by) {
          const [dx, dy] = [
            12 * Math.cos((turn * Math.PI) / 180),
            12 * Math.sin((turn * Math.PI) / 180),
          ];
          const clamp = (v: number, most: number) =>
            Math.min(most, Math.max(0, v));
          // Moves are on the rink, which reads up from the near boards.
          const at: [number, number] = [
            clamp(one.x + dx, head.rink.length),
            clamp(head.rink.width - one.y + dy, head.rink.width),
          ];
          const moved = [{ id: one.id, at }];
          const { lanes } = scene({ ...props, now, moved });
          if (!lanes.length) continue;
          // The last two are tall: a phone's, in the page and full.
          for (const stage of [
            ...stages,
            { w: 390, h: 420 },
            { w: 390, h: 650 },
          ]) {
            const page = draw({ size: stage, now, moved });
            const shown = inPicture(page, stage);
            const [, ox = 0, oy = 0, ppf = 0] = (
              page.match(
                /translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)/,
              ) ?? []
            ).map(Number);
            const where = `${stage.w}x${stage.h} at ${now}: ${one.id} to ${at.map(Math.round)}`;
            for (const lane of lanes) {
              if (!shown.has(lane.to)) wrong.push(`${where}: ${lane.to} cut`);
              for (const [x, y] of [lane.from, lane.end]) {
                ends++;
                const [px, py] = [ox + x * ppf, oy + y * ppf];
                if (px < 0 || px > stage.w || py < 0 || py > stage.h)
                  wrong.push(
                    `${where}: end ${Math.round(px)},${Math.round(py)}`,
                  );
              }
            }
          }
        }
    }
    expect(ends).toBeGreaterThan(300);
    expect(wrong).toEqual([]);
  });

  it("never leaves out whoever a line goes to, however he is cut", () => {
    const moved = [{ id: 1, at: [40, 20] as [number, number] }];
    const found = scene({ ...props, moved });
    const linked = found.lanes.map((lane) => lane.to);
    expect(linked.length).toBeGreaterThan(0);
    // Everybody cut by an edge.
    const left = leftOut(found, () => true);
    for (const id of linked) expect(left.has(id)).toBe(false);
    expect(left.size).toBeGreaterThan(0);
  });

  it("holds every skater the film's picture shows", () => {
    const film = filmCamera([0, 0, 0], [8, 20, 60]);
    if (!film) throw new Error("no film camera");
    const view = filmView(head, film, 16 / 9);
    const { width } = head.rink;
    let checked = 0;
    for (const stage of stages)
      for (const now of [5, 20, 33, 55]) {
        const shown = inPicture(
          draw({ size: stage, now, lens: () => film }),
          stage,
        );
        for (const one of followed(scene({ ...props, now }).skaters)) {
          const at = project(
            view,
            16 / 9,
            ofRink([one.x, width - one.y], head.rink, 3),
          );
          if (!at || at.some((n) => n < 0 || n > 1)) continue;
          checked++;
          expect(shown, `${stage.w}x${stage.h} at ${now}`).toContain(one.id);
        }
      }
    expect(checked).toBeGreaterThan(0);
  });

  it("rests near on a tall stage, however many the film shows", () => {
    const film = filmCamera([0, 0, 0], [8, 20, 60]);
    if (!film) throw new Error("no film camera");
    for (const stage of [
      { w: 390, h: 270 },
      { w: 390, h: 650 },
      { w: 532, h: 540 },
    ])
      for (const now of [5, 20, 33, 55]) {
        const page = draw({ size: stage, now, lens: () => film });
        const ppf = Number(page.match(/scale\(([\d.]+)\)/)?.[1]);
        // The ice fills the height: no whole rink, no dark bands.
        expect(ppf * (head.rink.width + 4)).toBeGreaterThanOrEqual(
          stage.h - 0.5,
        );
        // Where the film looks at few, the view moves on to more of them.
        expect(inPicture(page, stage).size).toBeGreaterThan(1);
      }
  });

  it("holds every line on a tall stage too", () => {
    let ends = 0;
    for (const stage of [
      { w: 390, h: 270 },
      { w: 390, h: 650 },
    ])
      for (const x of [8, 60, 100, 150, 192])
        for (const y of [3, 42, 82]) {
          const moved = [{ id: 1, at: [x, y] as [number, number] }];
          const page = draw({ size: stage, moved });
          const shown = inPicture(page, stage);
          const [, ox = 0, oy = 0, ppf = 0] = (
            page.match(/translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)/) ??
            []
          ).map(Number);
          for (const lane of scene({ ...props, moved }).lanes) {
            const where = `${stage.w}x${stage.h} at ${x},${y}`;
            expect(shown, where).toContain(lane.to);
            for (const [ex, ey] of [lane.from, lane.end]) {
              ends++;
              expect(ox + ex * ppf, where).toBeGreaterThanOrEqual(0);
              expect(ox + ex * ppf, where).toBeLessThanOrEqual(stage.w);
              expect(oy + ey * ppf, where).toBeGreaterThanOrEqual(0);
              expect(oy + ey * ppf, where).toBeLessThanOrEqual(stage.h);
            }
          }
        }
    expect(ends).toBeGreaterThan(0);
  });

  it("offers no button for the whole rink where that is what it shows", () => {
    // So far a move that the lines need all of the rink on a tall stage.
    const page = draw({
      size: { w: 390, h: 650 },
      moved: [{ id: 1, at: [8, 3] }],
    });
    expect(page).not.toContain("Whole rink");
  });

  it("shows the button once a player has been moved", () => {
    const page = draw({ moved: [{ id: 1, at: [150, 40] }] });
    expect(page).toContain("Whole rink</button>");
    expect(page).not.toContain("data-quiet");
  });
});

describe("what the view shows", () => {
  const skater = (id: number, x: number, y: number, moved = false): Skater => ({
    id,
    x,
    y,
    look: {
      side: "a",
      kind: "skater",
      kindSure: 100,
      color: 1,
      number: id,
      sure: 100,
    },
    known: "seen",
    chosen: false,
    moved,
  });

  it("opens on the skaters, with air around them", () => {
    const goalie = skater(9, 190, 42);
    goalie.look = { ...goalie.look, kind: "goalie" };
    const part = playPart([skater(1, 20, 30), skater(2, 60, 50), goalie]);
    expect(part).toEqual({ x: 40, y: 40, w: 56, h: 36 });
    expect(playPart([])).toBeUndefined();
  });

  it("eases to another part and never goes past it", () => {
    const from = { x: 0, y: 0, w: 50, h: 40 };
    const to = { x: 100, y: 0, w: 50, h: 40 };
    expect(ease(from, to, 0).x).toBe(0);
    expect(ease(from, to, 0.1).x).toBeLessThan(10);
    expect(ease(from, to, 10).x).toBeCloseTo(100, 1);
  });

  it("sets sweaters on one spot apart, and leaves a moved one be", () => {
    const two = apart([skater(1, 50, 40), skater(2, 50, 40)], 10);
    const gap = (m: Map<number, readonly number[]>) =>
      Math.abs((m.get(1)?.[0] ?? 0) - (m.get(2)?.[0] ?? 0));
    expect(gap(two)).toBeCloseTo(6.8, 1);
    const held = apart([skater(1, 50, 40, true), skater(2, 51, 40)], 10);
    expect(held.get(1)).toEqual([50, 40]);
    expect(gap(held)).toBeCloseTo(6.8, 1);
    expect(apart([skater(1, 10, 10), skater(2, 60, 10)], 10).get(2)).toEqual([
      60, 10,
    ]);
  });
});

describe("the small picture beside the film", () => {
  const small = (more: Partial<Parameters<typeof Beside>[0]> = {}) =>
    renderToStaticMarkup(
      <Beside head={head} view={props} press={() => {}} {...more} />,
    );

  it("shows the players without numbers, and no official", () => {
    const page = small();
    const players = record
      .present(20)
      .ids.filter((id) => look(id, 20).kind !== "official");
    expect(page).toContain('aria-label="Enlarge the rink"');
    const marks = (html: string) => count(html, /<g transform="translate/);
    expect(marks(page) - marks(small({ view: undefined }))).toBe(
      players.length,
    );
    expect(page).not.toContain("</text>");
  });

  it("holds the film while the rink is the picture", () => {
    const page = small({ film: () => {} });
    expect(page).toContain('aria-label="Enlarge the film"');
    expect(page).toContain("<canvas");
    expect(page).not.toContain("<svg");
  });

  it("copies the middle of the film, whole in height", () => {
    const drawn: unknown[][] = [];
    const to = {
      width: 200,
      height: 100,
      getContext: () => ({ drawImage: (...all: unknown[]) => drawn.push(all) }),
    } as unknown as HTMLCanvasElement;
    const from = { width: 600, height: 200 } as HTMLCanvasElement;
    copyFilm(from, to);
    copyFilm({ width: 0, height: 0 } as HTMLCanvasElement, to);
    expect(drawn).toEqual([[from, 100, 0, 400, 200, 0, 0, 200, 100]]);
  });
});
