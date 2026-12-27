// The looks a figure can have. All of them stand on the same skeleton, so the
// same film moves any of them.
import {
  DoubleSide,
  type Material,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  type MeshStandardMaterial,
} from "three";
import { type Drawing, DRAWINGS } from "./drawing";

export type Shade = "drawn" | "glass" | "real";
export type Style = { name: string; model: string; shade: Shade; drawing?: Drawing };
export const STYLES = {
  playbook: { name: "Playbook", model: "real", shade: "drawn", drawing: DRAWINGS.playbook },
  comic: { name: "Comic", model: "real", shade: "drawn", drawing: DRAWINGS.comic },
  chalk: { name: "Chalkboard", model: "real", shade: "drawn", drawing: DRAWINGS.chalk },
  blueprint: { name: "Blueprint", model: "real", shade: "drawn", drawing: DRAWINGS.blueprint },
  pencil: { name: "Pencil", model: "real", shade: "drawn", drawing: DRAWINGS.pencil },
  spot: { name: "Ink", model: "real", shade: "drawn", drawing: DRAWINGS.spot },
  cartoon: { name: "Cartoon", model: "cartoon", shade: "drawn", drawing: DRAWINGS.playbook },
  xray: { name: "X-ray", model: "real", shade: "glass", drawing: DRAWINGS.xray },
  real: { name: "Broadcast", model: "real", shade: "real" },
} as const satisfies Record<string, Style>;
export type StyleName = keyof typeof STYLES;

/** A part's own material in this look, from what the file says of it. */
export function shaded(from: MeshStandardMaterial, shade: Shade, part: string): Material {
  if (part === "visor")
    return shade === "drawn"
      ? new MeshBasicMaterial({ color: "#cfe3ee", transparent: true, opacity: 0.15, depthWrite: false, side: DoubleSide })
      : new MeshPhysicalMaterial({
          ...{ color: "#dfe9ef", transparent: true, opacity: 0.16, roughness: 0.03, metalness: 0 },
          ...{ clearcoat: 1, clearcoatRoughness: 0.02, side: DoubleSide, depthWrite: false },
        });
  const one = from.clone();
  one.envMapIntensity = part === "sweater" ? 0.8 : 1;
  return one;
}
