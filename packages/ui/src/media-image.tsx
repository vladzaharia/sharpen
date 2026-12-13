import type { LucideIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";

export type ImageAsset = {
  src: string;
  alt: string;
  width: number;
  height: number;
};
type Photo = Pick<
  ComponentProps<"img">,
  | "loading"
  | "decoding"
  | "srcSet"
  | "sizes"
  | "onError"
  | "onLoad"
  | "crossOrigin"
> & {
  src?: string;
  alt: string;
  width: number;
  height: number;
  fallback?: string;
  fit?: "cover" | "contain";
  className?: string;
};

function Picture({
  src,
  alt,
  width,
  height,
  loading = "lazy",
  fallback,
  className = "",
  fit = "contain",
  onError,
  ...props
}: Photo) {
  const [failed, setFailed] = useState(false);
  const unavailable = !src || failed;
  return (
    <span
      className={`ui-image ${className}`}
      style={{ aspectRatio: `${width} / ${height}` }}
    >
      {unavailable ? (
        <span aria-hidden={!alt && !fallback ? true : undefined}>
          {fallback ?? alt}
        </span>
      ) : (
        <img
          {...props}
          src={src}
          alt={alt}
          width={width}
          height={height}
          loading={loading}
          style={{ objectFit: fit }}
          ref={(node) => {
            if (node?.complete && !node.naturalWidth) setFailed(true);
          }}
          onError={(event) => {
            setFailed(true);
            onError?.(event);
          }}
        />
      )}
    </span>
  );
}

/** A new source gets its own chance to load, even after an earlier failure. */
export function Image(props: Photo) {
  return <Picture key={`${props.src} ${props.srcSet}`} {...props} />;
}

export function AccessibleIcon({
  icon: Glyph,
  label,
  size = 20,
}: {
  icon: LucideIcon;
  label?: string;
  size?: number;
}) {
  return label ? (
    <Glyph size={size} role="img" aria-label={label} />
  ) : (
    <Glyph size={size} aria-hidden />
  );
}

export function PreviewFrame({
  device,
  title,
  children,
}: {
  device: "phone" | "browser" | "window";
  title: string;
  children: ReactNode;
}) {
  return (
    <figure className="ui-preview-frame" data-device={device}>
      <figcaption>{title}</figcaption>
      <div>{children}</div>
    </figure>
  );
}

/** Accept only the encoder's dark modules. The four-module quiet zone and
 * high-contrast backing belong to the rendered symbol, even in forced colors. */
export function QRCode({
  label,
  matrix,
  size = 160,
}: {
  label: string;
  matrix: readonly (readonly boolean[])[];
  size?: number;
}) {
  if (!Number.isFinite(size) || size <= 0)
    throw new RangeError("Use a positive QR size.");
  const width = matrix.length;
  if (!width || !matrix.every((row) => row.length === width))
    throw new RangeError("Use a square QR matrix.");
  const side = width + 8;
  let path = "";
  for (const [y, row] of matrix.entries()) {
    for (let x = 0; x < width; x++) {
      if (!row[x]) continue;
      const start = x;
      while (row[x + 1]) x++;
      path += `M${start + 4} ${y + 4}h${x - start + 1}v1H${start + 4}Z`;
    }
  }
  return (
    <svg
      role="img"
      aria-label={label}
      className="ui-qr"
      width={size}
      height={size}
      viewBox={`0 0 ${side} ${side}`}
      shapeRendering="crispEdges"
    >
      <rect width={side} height={side} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
