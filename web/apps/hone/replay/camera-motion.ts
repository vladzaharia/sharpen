// Exact critically damped step toward a fixed target, in game seconds.
// Carry velocity between pictures so a new measurement changes acceleration
// instead of instantly changing the direction of the camera.
export function glide(
  value: number,
  goal: number,
  speed: number | undefined,
  dt: number,
  response: number,
  limit = Infinity,
): [value: number, speed: number] {
  const v = speed ?? 0;
  if (!dt) return [value, v];
  const offset = value - goal;
  const decay = Math.exp(-dt / response);
  const change = dt * (v + offset / response);
  const next = goal + (offset + change) * decay;
  const velocity = (v - change / response) * decay;
  if (Math.abs(next - value) > dt * limit) {
    const capped = Math.sign(next - value) * limit;
    return [value + dt * capped, capped];
  }
  return [next, Math.min(limit, Math.max(-limit, velocity))];
}
