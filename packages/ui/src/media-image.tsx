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
