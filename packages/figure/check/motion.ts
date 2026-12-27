// How real a movement is, in numbers: every bone asked for 60 times a second.
import { Quaternion, Vector3 } from "three";
import rig from "../model/rig.json";
import { MOVES } from "../src/moves";
import { type Rig, SKATER, GOALIE, solver } from "../src/solve";
import { newStance, openTrack, type RawTrack } from "../src/track";

export type Numbers = Record<string, number>;
const HZ = 60;
const at = (list: number[], share: number) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(share * list.length))] ?? 0;
const mean = (list: number[]) => list.reduce((s, v) => s + v, 0) / Math.max(1, list.length);
const CHECKED = ["hips", "chest", "head", "leftUpperLeg", "rightUpperLeg", "leftLowerLeg", "rightLowerLeg", "leftFoot", "rightFoot", "leftUpperArm", "rightUpperArm", "leftLowerArm", "rightLowerArm", "leftHand", "rightHand", "stick"];

export function judge(raw: RawTrack, goalie = false, seconds?: [number, number], told = 0): Numbers | null {
  const track = openTrack(raw);
  if (!track) return null;
  const { solve, newPose } = solver(rig as unknown as Rig, goalie ? GOALIE : SKATER);
  const stance = newStance();
  const [from, to] = seconds ?? [track.from, track.to];
  const rows: { t: number; at: Map<string, Vector3>; turn: Map<string, Quaternion>; on: number[]; ahead: Vector3[]; sole: Vector3[]; knee: number[]; tip: number[] }[] = [];
  const posed = newPose();
  const L = (rig as unknown as Rig).lengths as { ankle: number };
  for (let t = from; t <= to; t += 1 / HZ) {
    if (!track.at(t, stance)) continue;
    solve(stance, posed);
    const feet = (["right", "left"] as const).map((side, i) => {
      const f = (rig as unknown as Rig).frames[`${side}Foot`] as Record<string, number[]>;
      const own = (v: number[]) => new Vector3(v[0], v[2], -(v[1] as number)).normalize();
      const turn = posed.turn[`${side}Foot`] as Quaternion;
      const up = own(f.up as number[]).applyQuaternion(turn);
      return { ahead: own(f.along as number[]).applyQuaternion(turn), sole: (posed.at[`${side}Foot`] as Vector3).clone().addScaledVector(up, -L.ankle), on: stance.onIce[i] as number, up };
    });
    const knee = (["right", "left"] as const).map((side) => {
      const [h, k, a] = ["UpperLeg", "LowerLeg", "Foot"].map((n) => posed.at[side + n] as Vector3) as [Vector3, Vector3, Vector3];
      return (h.clone().sub(k).angleTo(a.clone().sub(k)) * 180) / Math.PI;
    });
    rows.push({
      t,
      at: new Map(CHECKED.map((n) => [n, (posed.at[n] as Vector3).clone()])), turn: new Map(CHECKED.map((n) => [n, (posed.turn[n] as Quaternion).clone()])),
      on: feet.map((f) => f.on), ahead: feet.map((f) => f.ahead), sole: feet.map((f) => f.sole), knee, tip: feet.map((f) => (Math.acos(Math.min(1, f.up.y)) * 180) / Math.PI),
    });
  }
  if (rows.length < 20) return null;
  const slip: number[] = [], air: number[] = [], high: number[] = [], pop: number[] = [], speed: number[] = [], off: number[] = [];
  const quick: Record<string, number[]> = { hips: [], head: [], leftHand: [], leftFoot: [] };
  let worst = ["", 0] as [string, number];
  const flips: Record<string, number[]> = {};
  for (let i = 1; i + 1 < rows.length; i++) {
    const [a, b, c] = [rows[i - 1], rows[i], rows[i + 1]] as [(typeof rows)[0], (typeof rows)[0], (typeof rows)[0]];
    // He was out of sight in between.
    if (c.t - a.t > 2.5 / HZ) continue;
    const go = (c.at.get("hips") as Vector3).clone().sub(a.at.get("hips") as Vector3).multiplyScalar(HZ / 2);
    speed.push(Math.hypot(go.x, go.z));
    const lows = [0, 1].map((k) => (b.sole[k] as Vector3).y);
    air.push(Math.min(...lows) > 0.02 ? 1 : 0);
    for (const k of [0, 1]) {
      if ((b.on[k] as number) < 0.6) continue;
      const v = (c.sole[k] as Vector3).clone().sub(a.sole[k] as Vector3).multiplyScalar(HZ / 2).setY(0);
      const ahead = (b.ahead[k] as Vector3).clone().setY(0).normalize();
      const side = Math.abs(v.x * -ahead.z + v.z * ahead.x);
      slip.push(side);
      high.push(Math.abs(lows[k] as number));
      if (v.length() > 1) off.push((Math.asin(Math.min(1, side / v.length())) * 180) / Math.PI);
    }
    for (const n of CHECKED) {
      const d = ((a.turn.get(n) as Quaternion).angleTo(b.turn.get(n) as Quaternion) * 180 * HZ) / Math.PI;
      pop.push(d);
      if (d > worst[1]) worst = [n, d];
      if (told && d > told) (flips[n] ??= []).push(b.t, d);
    }
    for (const n of Object.keys(quick)) (quick[n] as number[]).push((a.at.get(n) as Vector3).clone().add(c.at.get(n) as Vector3).addScaledVector(b.at.get(n) as Vector3, -2).length() * HZ * HZ);
  }
  for (const [n, list] of Object.entries(flips)) {
    const runs: [number, number][] = [];
    for (let i = 0; i < list.length; i += 2) {
      const [t, d] = [list[i], list[i + 1]] as [number, number];
      const last = runs.at(-1);
      if (last && t - last[0] < 0.2) last[1] = Math.max(last[1], d);
      else runs.push([t, d]);
    }
    console.log(" ", n.padEnd(14), runs.map(([t, d]) => `${t.toFixed(1)}:${Math.round(d)}`).join(" "));
  }
  const knees = rows.flatMap((r) => r.knee);
  return {
    speed: mean(speed), slip: mean(slip), slip95: at(slip, 0.95), offSteel: mean(off), air: mean(air) * 100, lift95: at(high, 0.95) * 100,
    turn99: at(pop, 0.99), turnMax: worst[1], hips95: at(quick.hips as number[], 0.95), head95: at(quick.head as number[], 0.95), hand95: at(quick.leftHand as number[], 0.95), foot95: at(quick.leftFoot as number[], 0.95),
    kneeMin: at(knees, 0.02), kneeMax: at(knees, 0.98), edge95: at(rows.flatMap((r) => r.tip), 0.95),
  };
}

export const moves = () => Object.entries(MOVES).map(([name, move]) => ({ name, raw: move.track(), goalie: move.kind === "goalie", seconds: [0, move.seconds] as [number, number] }));
