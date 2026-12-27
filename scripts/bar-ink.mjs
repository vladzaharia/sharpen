// What the header is written in against what lies under it, measured on the picture itself.
import sharp from "sharp";

/** What small words need. */
const ENOUGH = 4.5;
/** What a sign needs where a line of the page runs under it. The rest of it lies on as much as words do. */
const SIGN = 3;
/** How much of what lies under a word may be something else, such as the edge of the next field. */
const EDGE = 0.1;

const linear = (value) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const light = ([red, green, blue]) =>
  0.2126 * linear(red / 255) +
  0.7152 * linear(green / 255) +
  0.0722 * linear(blue / 255);
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** The words and signs of the header that can be seen, with their ink. */
function written() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  const rgb = (color) => {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = color;
    pen.fillRect(0, 0, 1, 1);
    return [...pen.getImageData(0, 0, 1, 1).data];
  };
  return [...document.querySelectorAll(".shell-header__button")].flatMap(
    (button) => {
      const { color } = getComputedStyle(button);
      const name =
        button.getAttribute("aria-label") ?? button.textContent.trim();
      return [...button.children]
        .filter(
          // A team's own logo and an app's sign in its colors have no ink.
          (part) =>
            !part.matches(".shell-header__sign, .shell-header__count") &&
            !(
              part.matches(".shell-header__mark") &&
              getComputedStyle(part).maskImage === "none"
            ),
        )
        .flatMap((part) => {
          const { x, y, width, height } = part.getBoundingClientRect();
          if (width < 2 || height < 2) return [];
          // Under a sheet, a dialog or the curtain nobody reads it.
          const over = document.elementFromPoint(x + width / 2, y + height / 2);
          return over && button.contains(over)
            ? [
                {
                  name,
                  ink: rgb(color),
                  sign: !part.textContent.trim(),
                  x,
                  y,
                  width,
                  height,
                },
              ]
            : [];
        });
    },
  );
}

/** Each part of the header that cannot be read where it stands. */
export async function barFaults(page) {
  const parts = await page.evaluate(written);
  if (!parts.length) return [];
  const show = (visibility) =>
    page.evaluate((value) => {
      for (const button of document.querySelectorAll(".shell-header__button"))
        button.style.visibility = value;
    }, visibility);
  await show("hidden");
  const height = Math.ceil(
    Math.max(...parts.map((part) => part.y + part.height)),
  );
  const { width } = page.viewportSize();
  const shot = await page.screenshot({
    clip: { x: 0, y: 0, width, height },
    scale: "css",
  });
  await show("");
  const { data, info } = await sharp(shot)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const worst = new Map();
  for (const { name, ink, sign, ...box } of parts) {
    const own = light(ink);
    const found = [];
    const end = (from, size, most) => Math.min(Math.ceil(from + size), most);
    for (
      let y = Math.max(0, Math.floor(box.y));
      y < end(box.y, box.height, info.height);
      y++
    )
      for (
        let x = Math.max(0, Math.floor(box.x));
        x < end(box.x, box.width, info.width);
        x++
      ) {
        const at = (y * info.width + x) * info.channels;
        found.push(ratio(own, light(data.subarray(at, at + 3))));
      }
    found.sort((a, b) => a - b);
    const at = (share) => found[Math.floor(found.length * share)] ?? ENOUGH;
    const read = sign && at(EDGE) >= SIGN ? at(0.5) : at(EDGE);
    if (read < (worst.get(name) ?? ENOUGH)) worst.set(name, read);
  }
  return [...worst].map(
    ([name, read]) =>
      `the bar at ${width}: "${name}" reads ${read.toFixed(1)} to 1`,
  );
}
