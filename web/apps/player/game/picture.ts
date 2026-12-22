import { inlined } from "./use-pictures";

const COPIED = [
  "fill",
  "stroke",
  "stroke-width",
  "stroke-linejoin",
  "paint-order",
  "font-family",
  "font-weight",
  "font-stretch",
  "letter-spacing",
  "text-anchor",
];
const FONTS = [
  [
    "Archivo",
    "/fonts/archivo-latin.woff2",
    "font-weight:100 900;font-stretch:62% 125%;",
  ],
  ["Sharpen Clock Plain", "/fonts/sharpen-clock.woff2", ""],
] as const;
const SVG = "http://www.w3.org/2000/svg";
const WIDE = 1080;

/** The drawing as a PNG, with the font and the logos inside, so it reads nothing from
 * anywhere and the browser lets us save it. */
export async function pictureOf(svg: SVGSVGElement): Promise<Blob> {
  const faces = await Promise.all(
    FONTS.map(async ([name, address, range]) => {
      const font = await inlined(address);
      return font
        ? `@font-face{font-family:"${name}";${range}src:url(${font}) format("woff2")}`
        : "";
    }),
  );
  const { width, height } = svg.viewBox.baseVal;
  const high = Math.round((WIDE * height) / width);
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const drawn = svg.querySelectorAll<SVGElement>("[class]");
  copy.querySelectorAll<SVGElement>("[class]").forEach((part, index) => {
    const source = drawn[index];
    if (!source) return;
    const style = getComputedStyle(source);
    for (const name of COPIED)
      part.style.setProperty(name, style.getPropertyValue(name));
  });
  copy.setAttribute("width", String(WIDE));
  copy.setAttribute("height", String(high));
  const face = document.createElementNS(SVG, "style");
  face.textContent = faces.join("");
  copy.insertBefore(face, copy.firstChild);
  const image = new Image(WIDE, high);
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = WIDE;
  canvas.height = high;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas");
  context.drawImage(image, 0, 0);
  // Safari has the logos and the font of a drawing only after its first frame.
  await new Promise((done) => setTimeout(done, 60));
  context.drawImage(image, 0, 0, WIDE, high);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("No picture"))),
      "image/png",
    ),
  );
}
