import {
  type ComponentProps,
  createElement,
  type ReactElement,
  type ReactNode,
} from "react";

export type TextSize = "xs" | "sm" | "md" | "lg" | "xl" | "display";

type TextElement =
  | "span"
  | "p"
  | "strong"
  | "em"
  | "small"
  | "s"
  | "mark"
  | "cite";

export function Text<Tag extends TextElement = "span">({
  as,
  size,
  tone,
  weight,
  className = "",
  ...props
}: ComponentProps<Tag> & {
  as?: Tag;
  size?: TextSize;
  tone?: "muted" | "accent" | "default";
  weight?: "regular" | "strong";
}): ReactElement {
  return createElement(as ?? "span", {
    ...props,
    className: `ui-text ${className}`,
    "data-size": size,
    "data-tone": tone,
    "data-weight": weight,
  });
}

/** Document rank and the visual scale are independent. */
export function Heading({
  level,
  size = level === 1 ? "display" : level === 2 ? "xl" : "lg",
  className = "",
  ...props
}: ComponentProps<"h1"> & {
  level: 1 | 2 | 3 | 4 | 5 | 6;
  size?: TextSize;
}) {
  const Tag = `h${level}` as const;
  return (
    <Tag {...props} className={`ui-heading ${className}`} data-size={size} />
  );
}

export function Prose({ className = "", ...props }: ComponentProps<"div">) {
  return <div {...props} className={`ui-prose ${className}`} />;
}

export function Blockquote({
  children,
  attribution,
  ...props
}: ComponentProps<"blockquote"> & { attribution?: ReactNode }) {
  return (
    <figure className="ui-quote">
      <blockquote {...props}>{children}</blockquote>
      {attribution != null && <figcaption>{attribution}</figcaption>}
    </figure>
  );
}

export function DisplayValue({
  value,
  children,
  unit,
  className = "",
  ...props
}: Omit<ComponentProps<"data">, "value"> & {
  value: string | number;
  unit?: ReactNode;
}) {
  return (
    <data {...props} value={value} className={`ui-display-value ${className}`}>
      {children ?? value}
      {unit != null && <span className="ui-display-unit"> {unit}</span>}
    </data>
  );
}

/** One visible stamp in the document's reading order, also retained in print. */
export function Watermark({
  label,
  children,
  className = "",
  ...props
}: ComponentProps<"div"> & { label: string }) {
  return (
    <div {...props} className={`ui-watermark ${className}`}>
      <span>{label}</span>
      <div>{children}</div>
    </div>
  );
}
