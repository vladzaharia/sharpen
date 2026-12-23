import type { ReactNode } from "react";

type GlyphProps = { size?: number };

function Glyph({ size = 24, children }: GlyphProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const Stick = (props: GlyphProps) => (
  <Glyph {...props}>
    <path d="M20 2 11.6 17.6A4.5 4.5 0 0 1 7.6 20H4a2 2 0 0 1 0-4h3.1a1 1 0 0 0 .9-.5L15.5 2" />
    <path d="M17 20h4" />
  </Glyph>
);
export const Puck = (props: GlyphProps) => (
  <Glyph {...props}>
    <ellipse cx="12" cy="9" rx="10" ry="4" />
    <path d="M2 9v6c0 2.2 4.5 4 10 4s10-1.8 10-4V9" />
  </Glyph>
);
export const GoalNet = (props: GlyphProps) => (
  <Glyph {...props}>
    <path d="M3 21V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v15M9 4v13M15 4v13M3 10.5h18M3 17h18" />
  </Glyph>
);
export const GoalieMask = (props: GlyphProps) => (
  <Glyph {...props}>
    <path d="M12 2C7 2 4 5.6 4 10.5c0 3 .8 5.5 2.5 8L9 22h6l2.5-3.5c1.7-2.5 2.5-5 2.5-8C20 5.6 17 2 12 2Z" />
    <path d="M7.5 9.5h9M8 13.5h8M10 17.5h4" />
  </Glyph>
);
export const Cone = (props: GlyphProps) => (
  <Glyph {...props}>
    <path d="M2.5 21h19M5 21l5.2-17.2a1 1 0 0 1 1-.8h1.6a1 1 0 0 1 1 .8L19 21M8.3 10h7.4M6.5 16h11" />
  </Glyph>
);
export const Stone = (props: GlyphProps) => (
  <Glyph {...props}>
    <path d="M2 14.5 7 10h15l-5 4.5ZM2 14.5V20h15v-5.5M17 20l5-4.5V10M9 6.5 7.5 4M13 6V2.5M17 6.5 18.5 4" />
  </Glyph>
);
export const Skate = (props: GlyphProps) => (
  <Glyph {...props}>
    <path d="M5 2h5.5l1 4.5c.4 1.7 1.5 2.5 3.2 3l2.3.6a4 4 0 0 1 3 3.9v1H5.5a1 1 0 0 1-1-1.1C5 10 6 7.5 5 2ZM8.5 15v5M16 15v5M2.5 18.5A2 2 0 0 0 4.5 20H18a3.5 3.5 0 0 0 3.5-2.5M11.8 7.5h-2" />
  </Glyph>
);
