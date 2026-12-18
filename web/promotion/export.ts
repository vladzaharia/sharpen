import { type PrintLayout, pdfPage, rectangle } from "./export-pdf";

function artwork(svg: string) {
  const root = new DOMParser().parseFromString(
    svg,
    "image/svg+xml",
  ).documentElement;
  if (
    root.localName !== "svg" ||
    root.namespaceURI !== "http://www.w3.org/2000/svg"
  )
    throw new Error("Invalid artwork");
  return { root, viewBox: rectangle(root.getAttribute("viewBox")) };
}

// Resize the self-contained SVG before decoding it so WebKit rasterizes
// the artwork at the target resolution. A data URL stays within the site's CSP.
async function raster(
  { root, viewBox }: ReturnType<typeof artwork>,
  width: number,
  encode: (ctx: CanvasRenderingContext2D) => Promise<Blob>,
) {
  const height = Math.round((width * viewBox[3]) / viewBox[2]);
  if (
    !Number.isInteger(width) ||
    width < 1 ||
    height < 1 ||
    Math.max(width, height) > 4096 ||
    width * height > 12_000_000
  )
    throw new Error("Invalid export size");
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(root))}`;
  await image.decode();

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext("2d", {
      alpha: false,
      willReadFrequently: true,
    });
    if (!ctx) throw new Error("Couldn’t create image");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    return await encode(ctx);
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export async function sharePNG(svg: string, width: number): Promise<Blob> {
  return raster(
    artwork(svg),
    width,
    (ctx) =>
      new Promise((resolve, reject) => {
        ctx.canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error("Couldn’t save image"));
        }, "image/png");
      }),
  );
}

// Deflate opaque RGB in small strips. Avoid a full second page-sized pixel
// buffer and JPEG artifacts on the small QR modules.
function deflate(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas;
  let y = 0;
  const pixels = new ReadableStream<BufferSource>({
    pull(controller) {
      if (y === height) return controller.close();
      const rows = Math.min(96, height - y);
      const { data } = ctx.getImageData(0, y, width, rows);
      const rgb = new Uint8Array(width * rows * 3);
      for (let i = 0, j = 0; i < data.length; i += 4) {
        rgb[j++] = data[i] ?? 0;
        rgb[j++] = data[i + 1] ?? 0;
        rgb[j++] = data[i + 2] ?? 0;
      }
      controller.enqueue(rgb);
      y += rows;
    },
  });
  return new Response(
    pixels.pipeThrough(new CompressionStream("deflate")),
  ).blob();
}

export async function printPDF(
  svg: string,
  layout: PrintLayout,
  links: readonly { label: string; url: string }[],
  title: string,
): Promise<Blob> {
  const art = artwork(svg);
  const targets = Array.from(
    art.root.querySelectorAll("[data-link-index]"),
    (marker) => {
      const index = marker.getAttribute("data-link-index") ?? "";
      const link = links[Number(index)];
      if (!/^\d+$/.test(index) || !link) throw new Error("Missing print link");
      return { ...link, box: rectangle(marker.getAttribute("data-link-box")) };
    },
  );
  // The illustration extends past trim. Reveal that edge at the same
  // 300 dpi instead of stretching the card or moving its QR codes.
  if (layout === "card-bleed") {
    const [x, y, w, h] = art.viewBox;
    const bleed = 300 / 8;
    art.viewBox = [x - bleed, y - bleed, w + 2 * bleed, h + 2 * bleed];
    art.root.setAttribute("viewBox", art.viewBox.join(" "));
  }
  const width = layout.startsWith("card") ? art.viewBox[2] : 2550;
  return raster(art, width, async (ctx) =>
    pdfPage(
      layout,
      title,
      {
        width,
        height: ctx.canvas.height,
        data: await deflate(ctx),
      },
      art.viewBox,
      targets,
    ),
  );
}
