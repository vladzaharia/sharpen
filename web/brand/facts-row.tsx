import type { LucideIcon } from "lucide-react";
import "./css/core.css";

export type Fact = { icon: LucideIcon; text: string };

/** Icon and text facts (date, rink, locker room, jersey). Each stays whole; the row wraps by item. */
export function FactsRow({ items }: { items: readonly Fact[] }) {
  return (
    <ul className="facts-row">
      {items.map(({ icon: Icon, text }) => (
        <li className="facts-row__item" key={text}>
          <Icon aria-hidden />
          {text}
        </li>
      ))}
    </ul>
  );
}
