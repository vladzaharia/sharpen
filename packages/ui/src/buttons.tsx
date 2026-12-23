import { type ComponentProps, useId } from "react";
import { type Blockable, blockedProps } from "./blocked.js";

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
  className,
  type = "button",
  children,
  ...props
}: ComponentProps<"button"> & ButtonLook & Blockable) {
  const note = useId();
  return (
    <button
      {...props}
      {...(blocked && blockedProps(blocked, note, props["aria-describedby"]))}
      type={type}
      className={buttonClass({ variant, size, wide }, className)}
    >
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
