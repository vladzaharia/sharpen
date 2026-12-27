// The drawn minute: nobody real. Loaded when somebody asks for it.
import type { RawTrack } from "../../src";
import { HERE, record } from "./files";

type Thing = RawTrack & { from: number };
type Drawn = {
  body: { rate: number; things: Record<string, Thing> };
  minute: {
    seconds: number; rate: number;
    teams: Record<"a" | "b", { name: string; color: string }>;
    things: { id: string; kind: string; team: string; number: string | null; from: number; x: (number | null)[]; y: (number | null)[] }[];
  };
};
export async function openDrawn() {
  const { body, minute } = await record<Drawn>(`${HERE}models/drawn.js`);
  const track = (id: string): RawTrack => {
    const { from, xyz, how, sure, stick } = body.things[id] as Thing;
    return { rate: body.rate, from, xyz, how, sure, stick };
  };
  return { minute, track };
}
