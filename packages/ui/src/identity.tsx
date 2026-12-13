import {
  Children,
  type ComponentProps,
  isValidElement,
  type ReactElement,
  useId,
  useState,
} from "react";
import { Button } from "./buttons.js";
import { Item } from "./details.js";

type Identity = {
  name: string;
  src?: string;
  size?: "sm" | "md" | "lg";
};

type AvatarProps = Omit<ComponentProps<"span">, "children"> &
  Identity & { decorative?: boolean };

function initials(name: string) {
  const words = name.trim().split(/\s+/);
  const first = words[0] || "";
  const last = words.length > 1 ? words.at(-1) || "" : "";
  return ([...first][0] || "?") + ([...last][0] ?? "");
}

function Photo({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  // An image can already have failed before the server-rendered page hydrates.
  if (failed) return null;
  return (
    <img
      alt=""
      src={src}
      ref={(image) => {
        if (image?.complete && !image.naturalWidth) setFailed(true);
      }}
      onError={() => setFailed(true)}
    />
  );
}

export function Avatar({
  name,
  src,
  size = "md",
  decorative = false,
  className = "",
  ...props
}: AvatarProps) {
  return (
    <span
      {...props}
      role="img"
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
      className={`ui-avatar ${className}`}
      data-size={size}
    >
      {initials(name)}
      {src && <Photo key={src} src={src} />}
    </span>
  );
}

export function Person({
  name,
  src,
  size,
  ...props
}: Omit<ComponentProps<typeof Item>, "lead" | "name"> & Identity) {
  return (
    <Item
      {...props}
      lead={<Avatar decorative name={name} src={src} size={size} />}
      name={name}
    />
  );
}

export function AvatarGroup({
  children,
  label,
  max,
  className = "",
  ...props
}: Omit<ComponentProps<"figure">, "children"> & {
  label: string;
  max?: number;
  children: ReactElement<AvatarProps> | readonly ReactElement<AvatarProps>[];
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const people = Children.toArray(children).filter(isValidElement<AvatarProps>);
  const limit =
    max != null && Number.isFinite(max)
      ? Math.max(1, Math.floor(max))
      : people.length;
  if (!people.length) return null;
  const extra = people.length - limit;
  return (
    <figure {...props} className={`ui-avatars ${className}`} aria-label={label}>
      <div
        className="ui-avatars__stack"
        aria-hidden={(expanded && extra > 0) || undefined}
      >
        {people.slice(0, limit)}
      </div>
      {extra > 0 && (
        <>
          <Button
            aria-controls={id}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Hide names" : `${extra} more`}
          </Button>
          <ul
            id={id}
            hidden={!expanded}
            // biome-ignore lint/a11y/noRedundantRoles: Safari drops lists without visible markers.
            role="list"
          >
            {expanded &&
              people.map((person) => (
                <li key={person.key}>
                  <Avatar
                    decorative
                    name={person.props.name}
                    size="sm"
                    src={person.props.src}
                  />
                  {person.props.name}
                </li>
              ))}
          </ul>
        </>
      )}
    </figure>
  );
}
