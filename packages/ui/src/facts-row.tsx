import type { LucideIcon } from "lucide-react";
import type { ReactElement, ReactNode, Ref } from "react";
import type { Tone } from "./badge.js";

/** One short current value beside its sign. */
export type Fact = {
  text: ReactNode;
  /** An icon, a crest or a plate. The words beside it speak. */
  sign?: ReactElement;
  /** A lucide icon, when there is no sign. */
  icon?: LucideIcon;
  tone?: Tone;
  /** A fact that opens something is underlined. */
  href?: string;
};

const blank = ({ text }: Fact) =>
  text == null || text === false || (typeof text === "string" && !text.trim());

function Item({ text, sign, icon: Icon, tone, href }: Fact) {
  const inner = (
    <>
      {sign ? (
        <span className="facts-row__sign" aria-hidden>
          {sign}
        </span>
      ) : (
        Icon && <Icon aria-hidden />
      )}
      <span>{text}</span>
    </>
  );
  return (
    <li className="facts-row__item" data-status-tone={tone}>
      {href ? <a href={href}>{inner}</a> : inner}
    </li>
  );
}

/** Two or three across, six at most. */
export function Facts({
  ref,
  items,
}: {
  ref?: Ref<HTMLUListElement>;
  items: readonly Fact[];
}) {
  const facts = items.filter((item) => !blank(item)).slice(0, 6);
  if (!facts.length) return null;
  return (
    <ul ref={ref} className="facts-row">
      {facts.map((fact, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: facts have no id and can share words
        <Item key={i} {...fact} />
      ))}
    </ul>
  );
}

/** Facts with an element of its own before them. */
export function FactsRow({
  ref,
  items,
  leading,
}: {
  ref?: Ref<HTMLUListElement>;
  items: readonly Fact[];
  leading?: ReactNode;
}) {
  return (
    <Facts ref={ref} items={leading ? [{ text: leading }, ...items] : items} />
  );
}
