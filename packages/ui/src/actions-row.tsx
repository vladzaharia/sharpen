import { type ComponentProps, type ReactElement, useId } from "react";
import { type Blockable, blockedProps } from "./blocked.js";

type ActionProps = Blockable & {
  /** A decorative icon. The word under it speaks. */
  sign: ReactElement;
} & (
    | (ComponentProps<"button"> & { href?: undefined })
    | (ComponentProps<"a"> & { href: string })
  );

/** One quiet action: its sign over its word. */
export function Action({
  sign,
  blocked,
  className = "",
  children,
  ...props
}: ActionProps) {
  const note = useId();
  const shared = {
    ...(blocked && blockedProps(blocked, note, props["aria-describedby"])),
    className: `ui-actions-row__item ${className}`,
  };
  const content = (
    <>
      {sign}
      <span>{children}</span>
      {blocked && (
        <span hidden id={note}>
          {blocked}
        </span>
      )}
    </>
  );
  return props.href === undefined ? (
    <button type="button" {...props} {...shared}>
      {content}
    </button>
  ) : (
    <a {...props} {...shared}>
      {content}
    </a>
  );
}

/** Up to four quiet actions beside the main one. */
export function Actions({ className = "", ...props }: ComponentProps<"div">) {
  return <div {...props} className={`ui-actions-row ${className}`} />;
}

/** The foot of a stage: the one thing to press, then `Actions`. They stand on
 * one line where the page is wide. */
export function Foot({ className = "", ...props }: ComponentProps<"div">) {
  return <div {...props} className={`ui-foot ${className}`} />;
}
