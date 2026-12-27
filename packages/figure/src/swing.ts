// The sweater's hem swings: eight small bones around the waist, each a weight on
// a string that wants to hang, is held by the cloth, stays outside the thighs and
// lags behind when the player turns or stops. The only part that remembers.
import { Quaternion, Vector3 } from "three";
import type { Posed, Rig } from "./solve";

const LONG = 0.25;
const flat = (v: number[]) =>
  new Vector3(v[0] as number, v[2] as number, -(v[1] as number));

export function swinger(rig: Rig, thick: number) {
  const hems = rig.bones
    .filter((bone) => bone.name.startsWith("hem"))
    .map((bone) => ({
      name: bone.name,
      rest: flat(bone.tail).sub(flat(bone.head)).normalize(),
      tip: new Vector3(),
      was: new Vector3(),
    }));
  let settled = false;

  /** One small step of time. */
  function step(posed: Posed, dt: number) {
    for (const hem of hems) {
      const base = posed.at[hem.name] as Vector3;
      const hang = hem.rest.clone().applyQuaternion(posed.turn[hem.name] as Quaternion);
      // Cloth hangs down as far as its own stiffness lets it.
      hang.multiplyScalar(0.62).add(new Vector3(0, -0.38, 0)).normalize();
      const want = base.clone().addScaledVector(hang, LONG);
      if (!settled) {
        hem.tip.copy(want);
        hem.was.copy(want);
      }
      const speed = hem.tip.clone().sub(hem.was);
      hem.was.copy(hem.tip);
      hem.tip.addScaledVector(speed, Math.exp(-5.5 * dt));
      hem.tip.addScaledVector(want.sub(hem.tip), 1 - Math.exp(-70 * dt * dt * 60));
      // Outside both thighs.
      for (const side of ["left", "right"]) {
        const a = posed.at[`${side}UpperLeg`] as Vector3;
        const b = posed.at[`${side}LowerLeg`] as Vector3;
        const leg = b.clone().sub(a);
        const t = Math.min(1, Math.max(0, hem.tip.clone().sub(a).dot(leg) / leg.lengthSq()));
        const out = hem.tip.clone().sub(a.clone().addScaledVector(leg, t));
        const deep = thick - out.length();
        if (deep > 0) hem.tip.addScaledVector(out.normalize(), deep);
      }
      hem.tip.sub(base).normalize().multiplyScalar(LONG).add(base);
    }
    settled = true;
  }

  return {
    /** Moves the hem on by dt seconds and writes its bones. A jump in time starts it at rest. */
    swing(posed: Posed, dt: number) {
      if (!(dt > 0 && dt < 0.25)) {
        settled = false;
        for (let i = 0; i < 12; i++) step(posed, 1 / 60);
        for (const hem of hems) hem.was.copy(hem.tip);
      } else {
        const steps = Math.max(1, Math.round(dt * 90));
        for (let i = 0; i < steps; i++) step(posed, dt / steps);
      }
      for (const hem of hems) {
        const turn = posed.turn[hem.name] as Quaternion;
        const now = hem.rest.clone().applyQuaternion(turn);
        const to = hem.tip.clone().sub(posed.at[hem.name] as Vector3).normalize();
        turn.premultiply(new Quaternion().setFromUnitVectors(now, to));
      }
    },
  };
}
