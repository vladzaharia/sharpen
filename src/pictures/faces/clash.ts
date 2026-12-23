import {
  type Club,
  escapeXml,
  fill,
  holes,
  paint,
  punch,
  read,
  SNOW,
  shows,
  sign,
  WHITE,
  WIDTH,
} from "../draw";

const HEIGHT = 360;
type Half = { club: Club; time: string };

/** Two games at once: two small tickets that overlap, each the club you would play for. */
export function clash(first: Half, second: Half, alt: string) {
  const one = (id: string, { club, time }: Half, place: string) => {
    const p = paint(club);
    const ground = shows(club, [p.field, p.deep, SNOW]);
    const body = `<path fill="${ground}" d="M0 0H436V176H0Z"/>${sign(club, 6, 18, 138)}${fill(time.replace(/\s*[AP]M$/, ""), 176, 148, 120, 236, read(ground, p.ink, WHITE), { level: true })}`;
    return {
      drawn: `<g transform="${place}">${punch(id, body, holes(150, 176, 11), 436, 176)}</g>`,
      outline: `<g transform="${place}"><path d="M-9 -9H445V185H-9Z"/></g>`,
    };
  };
  const under = one("a", first, "translate(4 28) rotate(-3)");
  const over = one("b", second, "translate(240 150) rotate(3)");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXml(alt)}"><title>${escapeXml(alt)}</title>${punch("z", under.drawn, over.outline, WIDTH, HEIGHT)}${over.drawn}</svg>`;
}
