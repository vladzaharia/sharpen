import type { ComponentProps, CSSProperties } from "react";

const gaps = {
  none: "0px",
  xs: "var(--space-xs)",
  sm: "var(--space-sm)",
  md: "var(--space)",
  lg: "calc(1.5 * var(--space))",
};

export type LayoutGap = keyof typeof gaps;
type Flow = ComponentProps<"div"> & {
  gap?: LayoutGap;
  align?: "start" | "center" | "end" | "stretch" | "baseline";
};
type Arrange = Flow & {
  justify?: "start" | "center" | "end" | "space-between" | "space-evenly";
};

export function Stack({
  gap = "md",
  align,
  justify,
  style,
  className = "",
  ...props
}: Arrange) {
  return (
    <div
      {...props}
      className={`stack ui-flow ${className}`}
      style={{
        gap: gaps[gap],
        justifyItems: align,
        alignContent: justify,
        ...style,
      }}
    />
  );
}

export function Inline({
  gap = "sm",
  align,
  justify,
  wrap = true,
  className = "",
  style,
  ...props
}: Arrange & { wrap?: boolean }) {
  return (
    <div
      {...props}
      className={`ui-inline ui-flow ${className}`}
      style={{
        gap: gaps[gap],
        alignItems: align,
        justifyContent: justify,
        flexWrap: wrap ? "wrap" : "nowrap",
        ...style,
      }}
    />
  );
}

/** columns caps the count. A smaller parent always wins, down to one track. */
export function Grid({
  min = "14rem",
  columns,
  gap = "md",
  align,
  className = "",
  style,
  ...props
}: Flow & {
  /** Minimum track size, as a CSS length or a number of CSS pixels. */
  min?: string | number;
  columns?: number;
}) {
  const count =
    columns != null && Number.isFinite(columns)
      ? Math.max(1, Math.floor(columns))
      : null;
  const length = typeof min === "number" ? `${min}px` : min;
  const track = count
    ? `max(${length}, (100% - ${count - 1} * ${gaps[gap]}) / ${count})`
    : length;
  return (
    <div
      {...props}
      className={`ui-grid ui-flow ${className}`}
      style={{
        gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${track}), 1fr))`,
        gap: gaps[gap],
        alignItems: align,
        ...style,
      }}
    />
  );
}

export function Container({
  max = "var(--content-width)",
  inset = false,
  className = "",
  style,
  ...props
}: ComponentProps<"div"> & {
  max?: CSSProperties["maxInlineSize"];
  inset?: boolean;
}) {
  return (
    <div
      {...props}
      className={`ui-container ${className}`}
      style={{
        maxInlineSize: max,
        paddingInline: inset ? "var(--pad)" : undefined,
        ...style,
      }}
    />
  );
}

export function Center({
  overlay = false,
  gap = "sm",
  className = "",
  style,
  ...props
}: ComponentProps<"div"> & { overlay?: boolean; gap?: LayoutGap }) {
  return (
    <div
      {...props}
      className={`ui-center ui-flow ${className}`}
      data-overlay={overlay || undefined}
      style={{ gap: gaps[gap], ...style }}
    />
  );
}

export function AspectRatio({
  ratio = 16 / 9,
  fit = "cover",
  className = "",
  style,
  ...props
}: ComponentProps<"div"> & { ratio?: number; fit?: "contain" | "cover" }) {
  return (
    <div
      {...props}
      className={`ui-ratio ${className}`}
      data-fit={fit}
      style={{
        aspectRatio:
          ratio > 0 && Number.isFinite(ratio) ? String(ratio) : "16 / 9",
        ...style,
      }}
    />
  );
}

export function Divider({
  orientation = "horizontal",
  decorative = false,
  className = "",
  ...props
}: ComponentProps<"hr"> & {
  orientation?: "horizontal" | "vertical";
  decorative?: boolean;
}) {
  return (
    <hr
      {...props}
      className={`ui-divider ${className}`}
      aria-orientation={orientation}
      aria-hidden={decorative || undefined}
    />
  );
}
