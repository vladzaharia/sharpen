import type { ReactNode } from "react";
import type { Detail, GuideLink } from "./details/guide";
import { RinkSign, type SignName } from "./plan/signs";
import type { Row } from "./shelf";

export const away = (href: string) =>
  href.startsWith("https:")
    ? { target: "_blank", rel: "noopener noreferrer" }
    : {};

export function Links({ items }: { items: readonly GuideLink[] }) {
  if (!items.length) return null;
  return (
    <span className="rinks-panels__links">
      {items.map(({ label, href }) => (
        <a key={href} href={href} {...away(href)}>
          {label}
        </a>
      ))}
    </span>
  );
}
export function Facts({ items }: { items: readonly Detail[] }) {
  return (
    <ul className="rinks-panels__rows">
      {items.map(([title, text, ...links]) => (
        <li key={title} className="rinks-panels__fact">
          <b>{title}</b>
          <p>{text}</p>
          <Links items={links} />
        </li>
      ))}
    </ul>
  );
}
/** Rows of a shelf: a sign, a name, a short fact and what it costs or when it
 *  closes. Where there are few words, the whole sentence opens under them. */
export function Shelf({ rows }: { rows: readonly Row[] }) {
  return (
    <ul className="rinks-panels__rows">
      {rows.map(({ title, text, links, sign, short, end }) => {
        const head = (
          <>
            <RinkSign name={sign} />
            <span>
              <b>{title}</b>
              <small>{short ?? text}</small>
            </span>
            {end && <em>{end}</em>}
          </>
        );
        return (
          <li key={title} className="rinks-panels__shelf">
            {short ? (
              <details>
                <summary>{head}</summary>
                <p>{text}</p>
                <Links items={links} />
              </details>
            ) : (
              <>
                <div>{head}</div>
                <Links items={links} />
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
/** A row that opens something: a sign, a name and a line under it. */
export function Way({
  sign,
  name,
  fact,
  end,
  href,
  onClick,
}: {
  sign?: SignName;
  name: string;
  fact?: string;
  end?: ReactNode;
  href?: string;
  onClick?: () => void;
}) {
  const inside = (
    <>
      {sign && <RinkSign name={sign} />}
      <span>
        <b>{name}</b>
        {fact && <small>{fact}</small>}
      </span>
      {end}
    </>
  );
  return (
    <li>
      {href ? (
        <a className="rinks-panels__way" href={href} {...away(href)}>
          {inside}
        </a>
      ) : (
        <button className="rinks-panels__way" type="button" onClick={onClick}>
          {inside}
        </button>
      )}
    </li>
  );
}
