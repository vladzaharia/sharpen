import { mkdir, writeFile } from "node:fs/promises";
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";
import { contrastingInk } from "../../packages/ui/src/palette.ts";
import { imageLayers } from "../../src/core/icon-layers.ts";
import paths from "../../src/core/mark-paths.json" with { type: "json" };
import { primaryArt } from "../../src/core/primary-art.ts";
import { holidayArt } from "../holiday-art.ts";

export const mipmap = (name) =>
  name === "AppIcon" ? "ic_launcher" : `ic_${name.toLowerCase()}`;

function documentColor(hex) {
  const rgb = [1, 3, 5].map((i) =>
    (Number.parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(5),
  );
  return `srgb:${rgb.join(",")},1.00000`;
}

/** The front group comes first in Icon Composer. Leave the outer mask
 * to iOS and keep the scene separate from the specular foreground. */
async function apple(dir, icon, { background, layers, stage }) {
  const root = `${dir}/Icons/${icon.name}.icon`;
  await mkdir(`${root}/Assets`, { recursive: true });
  const groups = [];
  async function group(name, shapes, glass) {
    const file = `${name}.svg`;
    const svg = imageLayers({ layers: shapes }, false, name).replaceAll(
      '="256"',
      '="1024"',
    );
    await writeFile(`${root}/Assets/${file}`, svg);
    groups.push({
      name,
      layers: [{ name, "image-name": file, glass }],
      shadow: { kind: "neutral", opacity: glass ? 0.11 : 0 },
      translucency: { enabled: false, value: 0.12 },
    });
  }
  await group("Mark", layers.slice(stage), icon.pack !== "clean");
  if (stage) {
    const scene = layers.slice(0, stage);
    // Dark and tinted appearances replace the document fill. Keep the light
    // field behind dark enamel in the scene so the mark retains its contrast.
    if (!icon.edition && contrastingInk(background) === "#000")
      scene.unshift({ d: "M-4 -4H20V20H-4Z", fill: background });
    await group("Scene", scene, false);
  }
  const spec = {
    fill: { solid: documentColor(background) },
    groups,
    "supported-platforms": {
      squares: ["iOS"],
      ...(icon.name === "AppIcon" ? { circles: ["watchOS"] } : {}),
    },
  };
  const json = JSON.stringify(spec, null, 2).replace(
    /\[\s*"(iOS|watchOS)"\s*\]/g,
    '["$1"]',
  );
  await writeFile(`${root}/icon.json`, `${json}\n`);
}

// The logo occupies the middle 52% of a regular adaptive icon. Give the
// illustrated scenes their full 24-unit canvas inside Android's 2/3 mask,
// including the Cup pedestal and the stars at the corners.
const viewport = (icon) => (icon.edition ? 36 : 30.77);
function vector(shapes, icon) {
  const size = viewport(icon);
  const offset = (size - 16) / 2;
  const drawing = shapes
    .map(({ fill, d, clip }) => {
      const path = `<path android:fillColor="${fill}" android:fillType="evenOdd" android:pathData="${d}" />`;
      return clip
        ? `                <group>
                    <clip-path android:fillType="evenOdd" android:pathData="${clip}" />
                    ${path}
                </group>`
        : `                ${path}`;
    })
    .join("\n");
  return `        <vector android:height="108dp" android:width="108dp"
            android:viewportWidth="${size}" android:viewportHeight="${size}">
            <group android:translateX="${offset}" android:translateY="${offset}">
${drawing}
            </group>
        </vector>`;
}

// Android supplies both colors for a themed launcher icon. Keep details
// from the same scene in its alpha mask, quieter than the foreground.
// Recolors share a single mask for each treatment.
async function monochrome(dir, icon, { background, layers, stage }, generated) {
  if (icon.pack === "clean") return "launcher_mark";
  const kind =
    icon.edition?.replaceAll("-", "_") ??
    (icon.name.startsWith("Team")
      ? "team"
      : icon.name.startsWith("Light")
        ? "light"
        : icon.name.startsWith("Dark")
          ? "dark"
          : icon.pack);
  const name = `launcher_${kind}`;
  if (generated.has(name)) return name;
  generated.add(name);
  const size = 432; // 108dp at xxxhdpi
  const pixels = (shapes) => {
    const side = viewport(icon);
    const origin = (24 - side) / 2;
    const svg = imageLayers({ layers: shapes }, false).replace(
      'viewBox="0 0 24 24"',
      `viewBox="${origin} ${origin} ${side} ${side}"`,
    );
    return new Resvg(svg, { fitTo: { mode: "width", value: size } }).render()
      .pixels;
  };
  const back = pixels(layers.slice(0, stage));
  const front = pixels(layers.slice(stage));
  const inverse = !icon.edition && contrastingInk(background) === "#000";
  const mask = Buffer.alloc(front.length, 255);
  // resvg returns premultiplied sRGB. Keep the edges anti-aliased when
  // inverting dark ink, and let the mark cut through the scenery.
  const value = (data, i) =>
    data[i] * 0.3 + data[i + 1] * 0.55 + data[i + 2] * 0.15;
  for (let i = 0; i < mask.length; i += 4) {
    const alpha = front[i + 3];
    const light = value(front, i);
    const signal = inverse ? alpha - light : light;
    const scene = Math.max(0, value(back, i) - back[i + 3] * 0.12) * 0.62;
    mask[i + 3] = Math.round(
      Math.min(alpha, signal * 1.08) + scene * (1 - alpha / 255),
    );
  }
  await sharp(mask, { raw: { width: size, height: size, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toFile(`${dir}/res/drawable-xxxhdpi/${name}.png`);
  return name;
}

async function android(dir, icon, { background, layers, stage }, mask) {
  const path = `${dir}/res/mipmap-anydpi`;
  await mkdir(path, { recursive: true });
  const backdrop = stage
    ? `<background>
${vector([{ d: "M-11 -11H27V27H-11Z", fill: background }, ...layers.slice(0, stage)], icon)}
    </background>`
    : `<background android:drawable="@color/canvas" />`;
  await writeFile(
    `${path}/${mipmap(icon.name)}.xml`,
    `<?xml version="1.0" encoding="utf-8"?>
<!-- Generated by scripts/mobile/products.mjs -->
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    ${backdrop}
    <foreground>
${vector(layers.slice(stage), icon)}
    </foreground>
    <monochrome android:drawable="@drawable/${mask}" />
</adaptive-icon>
`,
  );
}
export async function iconAssets(app, icons, iosDirectory, androidDirectory) {
  await mkdir(`${androidDirectory}/res/drawable-xxxhdpi`, { recursive: true });
  const generated = new Set();
  for (const icon of icons) {
    const drawing = icon.edition
      ? holidayArt(app, icon.edition, paths[app])
      : primaryArt(app, paths[app], icon, icon.pack);
    if (
      drawing.stage >= drawing.layers.length ||
      (icon.edition && !drawing.stage)
    )
      throw new Error(`Missing artwork for ${app} ${icon.name}`);
    await apple(iosDirectory, icon, drawing);
    const mask = await monochrome(androidDirectory, icon, drawing, generated);
    await android(androidDirectory, icon, drawing, mask);
  }
}
