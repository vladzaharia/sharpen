import { brush, mix, type Paint, type Point, rad } from "./skater.ts";

type Set = {
  // Pad angle can recover on one side first. Look follows the puck through
  // the save; the chest catches up after the push.
  left: number;
  right: number;
  look: number;
  push: number;
  load?: number;
  glove?: number;
};

export function keeper(
  paint: Paint,
  x: number,
  y: number,
  scale: number,
  { left, right, look, push, load = 0, glove = 0 }: Set,
  side = 1,
) {
  const mark = brush(paint, x, y, scale, side);
  const down = (left + right) / 2;
  const hip = -105 + 46 * down + 7 * load;
  const tilt = push * 12 + look * 5;
  const shoulderY = hip - 57;
  const shoulders = 65 * Math.sin(tilt * rad);
  const leftHand: Point = [shoulders - 70 + push * 10, hip + 14];
  const catchElbow: Point = [shoulders + 67 + 7 * glove, hip - 18 + 14 * glove];
  const arm = (sign: number, elbow: Point) => {
    const dx = elbow[0] - shoulders - 46 * sign;
    const dy = elbow[1] - shoulderY;
    mark(
      "upper",
      shoulders + 46 * sign,
      shoulderY,
      -Math.atan2(dx, dy) / rad,
      sign,
      Math.hypot(dx, dy) / 45,
    );
  };
  const leg = (sign: number, d: number) => {
    const angle = mix(14 + 6 * load, 90, d);
    const a = angle * rad;
    // The contact passes from the runner to the inside edge of the pad.
    // Max projection along y keeps both the skate and the pad above ice.
    const at = -Math.max(
      10 * Math.sin(a) + 76 * Math.cos(a),
      18 * Math.sin(a) + 62 * Math.cos(a),
    );
    const knee = mix(36 + 7 * load, 23, d);
    const dx = knee - 26;
    mark(
      "thighPad",
      sign * 26,
      hip + 2,
      (-sign * Math.atan2(dx, at - hip)) / rad,
      sign,
      Math.hypot(dx, at - hip) / 31,
    );
    return () => {
      mark("legSkate", sign * knee, at, -sign * angle, sign, 1);
      mark("seal", sign * knee, at, -sign * angle, sign, 1);
    };
  };
  const elbow: Point = [shoulders - 68, hip - 14];
  mark("short", 0, hip, tilt * 0.5);
  const leftPad = leg(-1, left);
  const rightPad = leg(1, right);
  arm(-1, elbow);
  arm(1, catchElbow);
  mark("sweater", 0, hip, tilt);
  leftPad();
  rightPad();
  mark(
    "cage",
    shoulders + 11 * look + 4 * push,
    hip - 83 + 5 * load,
    look * 8 + tilt * 0.4,
  );
  mark("elbow", ...catchElbow, -32 + 16 * glove - 8 * look);
  mark("trapper", ...catchElbow, -32 + 16 * glove - 8 * look);
  const blade: Point = [-22 + 18 * look, 5];
  const dx = blade[0] - leftHand[0],
    dy = blade[1] - leftHand[1] - 6;
  const angle = -Math.atan2(dx, dy) / rad;
  mark("paddle", ...leftHand, angle, 1, Math.hypot(dx, dy) / 91);
  mark("paddleFoot", ...blade);
  mark("elbow", ...elbow, 102);
  mark("board", ...leftHand, -16 + look * 9);
}
