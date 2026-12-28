import { RotateCw } from "lucide-react";
import { type ComponentProps, useId } from "react";
import { type Blockable, blockedProps } from "./blocked.js";
import { useHeld } from "./held.js";

export type ButtonLook = {
  variant?: "primary" | "secondary" | "quiet" | "danger" | "ink";
  /** The one main action of a block. */
  size?: "big";
  /** As wide as what it stands in. */
  wide?: boolean;
};

export const buttonClass = (
  { variant = "secondary", size, wide }: ButtonLook,
  className = "",
) =>
  `button button--${variant}${size ? ` button--${size}` : ""}${wide ? " button--wide" : ""} ${className}`;

export function Button({
  variant,
  size,
  wide,
  blocked,
  working,
  disabled,
  className,
  type = "button",
  children,
  ...props
}: ComponentProps<"button"> &
  ButtonLook &
  Blockable & {
    /** Its own write is under way: it cannot be pressed again and carries the sign of work. */
    working?: boolean;
  }) {
  const note = useId();
  const held = useHeld();
  const main =
    variant === "primary" || variant === "danger" || type === "submit";
  return (
    <button
      {...props}
      {...(blocked && blockedProps(blocked, note, props["aria-describedby"]))}
      type={type}
      disabled={working || disabled || (held && main)}
      aria-busy={working || props["aria-busy"]}
      className={buttonClass({ variant, size, wide }, className)}
    >
      {/* The sign alone: the button keeps its one name, and says it is busy. */}
      {working && (
        <span className="in-flight" aria-hidden>
          <RotateCw size={14} />
        </span>
      )}
      {children}
      {blocked && (
        <span hidden id={note}>
          {blocked}
        </span>
      )}
    </button>
  );
}

export function IconButton({
  label,
  className = "",
  ...props
}: ComponentProps<typeof Button> & { label: string }) {
  return (
    <Button
      {...props}
      className={`icon-button ${className}`}
      aria-label={label}
      title={label}
    />
  );
}
