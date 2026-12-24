import { useState } from "react";

export function imageData(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Unable to read the image."));
    reader.readAsDataURL(blob);
  });
}

export function TeamLogo({
  id,
  size = 48,
  src,
}: {
  id?: string | null;
  size?: number;
  /** An image that is not an emoji: a kept logo of an unselected source. */
  src?: string;
}) {
  const [failed, setFailed] = useState<string>();
  const url = src ?? (id ? `/team-logos/${id}.png` : undefined);
  // No logo, no mark: a stand-in on every row would orient nobody.
  if (!url || url === failed) return null;
  return (
    <img
      className="team-logo"
      src={url}
      width={size}
      height={size}
      alt=""
      onError={() => setFailed(url)}
    />
  );
}

/** A light colour taken from the strongest pixels of a logo. */
export async function accent(source: Blob) {
  const bitmap = await createImageBitmap(source);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 16;
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    context.drawImage(bitmap, 0, 0, 16, 16);
    const pixels = context.getImageData(0, 0, 16, 16).data;
    let strongest = 25;
    let color: number[] | undefined;
    for (let i = 0; i < pixels.length; i += 4) {
      const channels = [pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0];
      const saturation = Math.max(...channels) - Math.min(...channels);
      if ((pixels[i + 3] ?? 0) > 180 && saturation > strongest) {
        strongest = saturation;
        color = channels;
      }
    }
    return (
      color &&
      `#${color
        .map((channel) =>
          Math.round((255 - channel) * 0.42 + 148)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")}`
    );
  } finally {
    bitmap.close();
  }
}
