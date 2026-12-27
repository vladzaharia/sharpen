import {
  AnimationClip,
  QuaternionKeyframeTrack,
  Vector3,
  VectorKeyframeTrack,
} from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import {
  away,
  falcons,
  home,
  practice,
  sheet,
} from "../../web/apps/hone/rig/demo/drill.ts";
import {
  circuit,
  circuitSeconds,
  strideSeconds,
  turnSeconds,
} from "../../web/apps/hone/rig/demo/skating.ts";
import { Pose } from "../../web/apps/hone/rig/pose.ts";
import { makePuck } from "../../web/apps/hone/rig/puck.ts";
import { makeRink } from "../../web/apps/hone/rig/rink.ts";
import { skater } from "./skater.mjs";

// Only hand-authored stances are exported. Real stances go straight to the
// runtime pose solver, never into this pipeline.
function clip(scene, solver, move, duration) {
  const times = [];
  const lap = move === "rush";
  const root = scene.getObjectByName("rig");
  const start = circuit(0);
  const vertical = new Vector3(0, 1, 0);
  const tracks = [];
  scene.traverse((bone) => {
    if (!bone.isBone || (!lap && bone === root)) return;
    tracks.push({ bone, property: "quaternion", data: [] });
    if (bone === root || bone.name === "pelvis" || bone.name === "stick")
      tracks.push({ bone, property: "position", data: [] });
  });
  const count = Math.ceil(
    duration * (scene.userData.style === "pro" && !lap ? 60 : 30),
  );
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    times.push(duration * t);
    if (lap) {
      const p = circuit(t);
      root.position
        .set((p.x - start.x) * 0.3048, 0, (start.y - p.y) * 0.3048)
        .applyAxisAngle(vertical, -start.yaw);
      root.quaternion.setFromAxisAngle(vertical, p.yaw - start.yaw);
      solver.apply(practice("stride", p.cycle, 0, 0, { ...p, yaw: 0 }));
    } else solver.apply(practice(move, t), move === "goalie");
    for (const { bone, property, data } of tracks) {
      const next = bone[property].toArray();
      const k = data.length;
      const flip =
        k > 0 &&
        property === "quaternion" &&
        next.reduce((v, n, j) => v + n * data[k - 4 + j], 0) < 0;
      data.push(...(flip ? next.map((v) => -v) : next));
    }
  }
  root.position.setScalar(0);
  root.quaternion.identity();
  return new AnimationClip(
    move,
    duration,
    tracks.map(({ bone, property, data }) => {
      const Track =
        property === "position" ? VectorKeyframeTrack : QuaternionKeyframeTrack;
      return new Track(`${bone.name}.${property}`, times, data);
    }),
  );
}

async function generate(name) {
  const animations = [];
  let scene;
  if (name === "puck" || name === "rink") {
    scene = (name === "puck" ? makePuck({ shadow: false }) : makeRink(sheet))
      .group;
    scene.scale.setScalar(0.3048);
  } else {
    const goalie = name.startsWith("goalie");
    const low = name.endsWith("-far");
    const style =
      name.replace(/^(skater|goalie)-?/, "").replace(/-?far$/, "") || "match";
    scene = skater(
      goalie ? away : style === "signature" ? falcons : home,
      low,
      goalie,
      name === "stick",
      name === "stick" ? "match" : style,
    );
    if (name === "stick") {
      scene.getObjectByName("stick").rotation.x = -0.71;
      scene.getObjectByName("blade").rotation.x = 0.71;
    } else {
      const solver = new Pose(scene);
      if (!low) {
        if (goalie) animations.push(clip(scene, solver, "goalie", 2.6));
        else {
          for (const [move, duration] of [
            ["stride", strideSeconds],
            ["crossover", turnSeconds],
            ["shot", 1.9],
          ])
            animations.push(clip(scene, solver, move, duration));
          if (style === "pro" || style === "signature")
            animations.push(clip(scene, solver, "rush", circuitSeconds));
        }
      }
      solver.apply(practice(goalie ? "goalie" : "stride", 0.16), goalie);
    }
  }
  scene.updateMatrixWorld(true);
  const bytes = await new GLTFExporter().parseAsync(scene, {
    binary: true,
    trs: true,
    animations,
  });
  // Transfer as base64 only in the asset compiler.
  const reader = new FileReader();
  return new Promise((resolve, reject) => {
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(new Blob([bytes]));
  });
}

window.generate = generate;
