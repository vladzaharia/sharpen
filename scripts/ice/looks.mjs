import {
  CylinderGeometry,
  IcosahedronGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";
import { loft, pow, smooth } from "./loft.mjs";

// Keep the same grip centres, runners and body dimensions across looks.
// Shape changes are applied in the rest pose, before binding.
export function tailor(geometry, bone, name, style) {
  if (style === "facets") {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    flat.computeVertexNormals();
    return flat;
  }
  if (bone === "stick" && style === "toon")
    return geometry.scale(1.27, 1, 1.27);
  if (bone === "blade" && style === "toon") return geometry.scale(1.2, 1.19, 1);
  if (name !== "sweater" || (style !== "toon" && style !== "vintage"))
    return geometry;
  const pos = geometry.attributes.position;
  const tex = geometry.attributes.uv;
  const toon = style === "toon";
  for (let n = 0; n < pos.count; n++) {
    const x = pos.getX(n),
      y = pos.getY(n),
      z = pos.getZ(n);
    const torso = tex.getY(n) < 0.5;
    const sleeve = !torso && tex.getX(n) < 0.5;
    const pants = !torso && tex.getX(n) > 0.75;
    const waist = smooth(1.07, 1.31, y) * (1 - smooth(1.43, 1.54, y));
    const scale = torso
      ? 1 + waist * (toon ? 0.11 : -0.065)
      : sleeve
        ? toon
          ? 1.055
          : 0.94
        : pants
          ? toon
            ? 1.07
            : 1.02
          : toon
            ? 1 + 0.18 * (1 - smooth(0.3, 0.48, y))
            : 0.96;
    const centre = (torso ? 0 : sleeve ? 0.2 : 0.11) * Math.sign(x);
    pos.setXYZ(
      n,
      centre + (x - centre) * scale,
      y + (pants && !toon ? 0.035 * (1 - smooth(0.65, 0.85, y)) : 0),
      z * scale,
    );
  }
  return geometry;
}

// A blank, single-surface face shield and a folded shell keep the silhouette
// readable in the faceted tactics model.
export function visor(add, goalie) {
  function panel(material, rows) {
    add(
      "head",
      material,
      loft(rows, 10, ([y, rx, rz, z], t) => {
        const a = 2 * Math.PI * t;
        return {
          xyz: [rx * pow(Math.sin(a), 0.8), y, z + rz * pow(Math.cos(a), 0.77)],
          shade: 0.86 + 0.14 * Math.cos(a),
        };
      }),
    );
  }
  panel("black", [
    [-0.111, 0.031, 0.06, 0.03],
    [-0.069, 0.089, 0.107, 0.025],
    [0.01, 0.103, 0.122, 0.021],
    [0.052, 0.107, 0.125, 0.005],
  ]);
  panel("shell", [
    [-0.044, 0.11, 0.122, -0.019],
    [0.054, 0.122, 0.148, 0.003],
    [0.112, 0.105, 0.12, -0.003],
    [0.147, 0.059, 0.074, -0.006],
    [0.155, 0.0001, 0.0001, 0],
  ]);
  panel("trim", [
    [0.031, 0.124, 0.153, 0.006],
    [0.052, 0.124, 0.154, 0.003],
  ]);
  panel("carbon", [
    [-0.049, 0.106, 0.133, 0.027],
    [0.021, 0.118, 0.146, 0.021],
    [0.032, 0.118, 0.147, 0.022],
  ]);
  panel("steel", [
    [0.012, 0.11, 0.146, 0.026],
    [0.022, 0.117, 0.147, 0.024],
  ]);
  panel("shell", [
    [goalie ? -0.154 : -0.098, 0.041, 0.061, 0.052],
    [-0.058, 0.104, 0.129, 0.027],
    [-0.046, 0.108, 0.132, 0.027],
  ]);
  add(
    "neck",
    "black",
    new CylinderGeometry(0.072, 0.09, 0.218, 8).translate(0, -0.017, 0),
  );
}

const up = new Vector3(0, 1, 0);
function support(add, bone, end, rad, low) {
  const turn = new Quaternion().setFromUnitVectors(up, end.clone().normalize());
  const member = new CylinderGeometry(
    rad * 0.74,
    rad,
    end.length(),
    low ? 6 : 10,
  );
  member.applyQuaternion(turn).translate(end.x * 0.5, end.y * 0.5, end.z * 0.5);
  add(bone, "core", member);
}

// Internal links occupy their actual bind offsets. These remain visible in
// exported cutaway GLBs even without the in-viewer lighting effects.
export function cutaway(add, low, bones) {
  for (const [name, { bone }] of bones) {
    if (["rig", "stick", "blade"].includes(name)) continue;
    const radius = name.startsWith("hand")
      ? 0.028
      : name === "head"
        ? 0.069
        : 0.039;
    add(
      name,
      "pivot",
      low ? new IcosahedronGeometry(radius) : new SphereGeometry(radius, 10, 8),
    );
    if (bone.parent.name !== "rig")
      support(add, bone.parent.name, bone.position, 0.031, low);
  }
}
