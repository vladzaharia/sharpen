// What the film on this Mac says of itself: its camera, the sweaters, moments
// worth a look. It lies beside the film (film/scene.json) and never here;
// without it the page shows the drawn minute.
import type { Kit } from "../../src";
import type { FilmCamera } from "./lens";

type Side = "a" | "b";
type Scene = {
  camera: FilmCamera;
  teams: Record<Side, { name: string; color: string }>;
  worn: Record<Side, Partial<Kit> & { main: string }>;
  /** Who wears something else than his side, by side and number. */
  own: Record<string, Kit["gear"]>;
  /** The puck of one record, looked for in another that began so many seconds earlier. */
  puckFrom: Record<string, [string, number]>;
  begin: Record<string, number>;
  best: { record: string; from: number; to: number };
  good: Record<string, { record: string; id: string; t: number }>;
};
export const SCENE: Scene | null = __SCENE__ as Scene | null;
