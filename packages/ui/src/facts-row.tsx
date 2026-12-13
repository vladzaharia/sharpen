import type { LucideIcon } from "lucide-react";
import type { ReactNode, Ref } from "react";

export type Fact = { icon: LucideIcon; text: string };

/** Keep each fact together. Allow a very long venue to wrap inside its item. */
export function FactsRow({
  ref,
  items,
  leading,
}: {
  ref?: Ref<HTMLUListElement>;
  items: readonly Fact[];
  leading?: ReactNode;
}) {
  const facts = items.filter((item) => item.text.trim());
  if (!leading && !facts.length) return null;
  return (
    <ul ref={ref} className="facts-row">
      {leading && <li className="facts-row__item">{leading}</li>}
      {facts.map(({ icon: Icon, text }, i) => (
        <li
          className="facts-row__item"
          // biome-ignore lint/suspicious/noArrayIndexKey: duplicate facts can share text and a glyph
          key={`${i}-${text}`}
        >
          <Icon aria-hidden />
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}
