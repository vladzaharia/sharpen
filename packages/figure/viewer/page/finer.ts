// Divides the large faces of a mesh. Whether an edge is halved depends on that
// edge alone, so two faces that share it never part.
import { BufferAttribute, BufferGeometry } from "three";

export function finer(from: BufferGeometry, longest: number): BufferGeometry {
  const names = Object.keys(from.attributes);
  const lists = names.map((name) => {
    const one = from.getAttribute(name);
    const out: number[] = [];
    for (let i = 0; i < one.count; i++) for (let k = 0; k < one.itemSize; k++) out.push(one.getComponent(i, k));
    return { name, wide: one.itemSize, out };
  });
  const place = lists.find((one) => one.name === "position")?.out as number[];
  const count = from.getAttribute("position").count;
  let faces = from.index ? Array.from(from.index.array) : Array.from({ length: count }, (_, i) => i);
  let size = count;
  const long = (a: number, b: number) =>
    Math.hypot((place[3 * a] as number) - (place[3 * b] as number), (place[3 * a + 1] as number) - (place[3 * b + 1] as number), (place[3 * a + 2] as number) - (place[3 * b + 2] as number)) > longest;
  for (let round = 0; round < 8; round++) {
    const halves = new Map<number, number>();
    const half = (a: number, b: number) => {
      const key = Math.min(a, b) * 2 ** 26 + Math.max(a, b);
      const has = halves.get(key);
      if (has !== undefined) return has;
      for (const { wide, out } of lists) for (let k = 0; k < wide; k++) out.push(((out[wide * a + k] as number) + (out[wide * b + k] as number)) / 2);
      halves.set(key, size);
      return size++;
    };
    const next: number[] = [];
    for (let i = 0; i < faces.length; i += 3) {
      let [a, b, c] = [faces[i], faces[i + 1], faces[i + 2]] as [number, number, number];
      const cuts = [long(a, b), long(b, c), long(c, a)];
      const many = cuts.filter(Boolean).length;
      // Turned so that the one edge that differs from the other two comes first.
      const first = many === 1 ? cuts.indexOf(true) : many === 2 ? cuts.indexOf(false) : 0;
      if (first === 1) [a, b, c] = [b, c, a];
      if (first === 2) [a, b, c] = [c, a, b];
      if (many === 0) next.push(a, b, c);
      else if (many === 1) {
        const m = half(a, b);
        next.push(a, m, c, m, b, c);
      } else if (many === 2) {
        const [m, n] = [half(b, c), half(c, a)];
        next.push(a, b, m, a, m, n, n, m, c);
      } else {
        const [m, n, o] = [half(a, b), half(b, c), half(c, a)];
        next.push(a, m, o, m, b, n, o, n, c, m, n, o);
      }
    }
    const done = next.length === faces.length;
    faces = next;
    if (done) break;
  }
  const made = new BufferGeometry();
  for (const { name, wide, out } of lists) made.setAttribute(name, new BufferAttribute(new Float32Array(out), wide));
  made.setIndex(faces);
  return made;
}
