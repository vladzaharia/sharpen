import type { LucideIcon } from "lucide-react";

export type Fact = { icon: LucideIcon; text: string };

/** Keep each fact together. Allow a very long venue to wrap inside its item. */
export function FactsRow({ items }: { items: readonly Fact[] }) {
  const facts = items.filter((item) => item.text.trim());
  if (!facts.length) return null;
  return (
    <ul className="facts-row">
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
