import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import type { Detail, GuideLink } from "./details/guide";
import { RinkSign, type SignName } from "./plan/signs";
import { closes, type Row } from "./shelf";

/** What goes wrong when it is not read. */
export const Warning = ({ children }: { children: ReactNode }) => (
  <div className="rinks-panels__warning" role="note">
    <TriangleAlert aria-hidden="true" />
    <p>
      <span className="sr-only">Warning: </span>
      {children}
    </p>
  </div>
);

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
/** What a sentence costs: "$21.80", "for skaters". */
const costs = (text: string) =>
  [
    ...text.matchAll(
      /(\$\d+(?:\.\d\d)?)(?: ((?:for|per|at the) (?:two |Large |Small )?\w+(?: minutes)?|online))?/g,
    ),
  ].map(([, price = "", what]) => ({ price, what }));

/** Facts with their price first, or today's closing time where a day is given.
 * On a holiday the closing time of a usual day is left out. */
export function Facts({
  items,
  day,
  holiday = false,
}: {
  items: readonly Detail[];
  day?: number;
  holiday?: boolean;
}) {
  const rows = items.map(([title, text, ...links]) => ({
    title,
    text,
    links,
    lead: day
      ? [holiday ? undefined : closes(text, day)].flatMap((price) =>
          price ? [{ price, what: "today" }] : [],
        )
      : costs(text),
  }));
  if (day) rows.sort((a, b) => b.lead.length - a.lead.length);
  return (
    <ul className="rinks-panels__rows">
      {rows.map(({ title, text, links, lead }) => (
        <li key={title} className="rinks-panels__fact">
          <b>{title}</b>
          {lead.length > 0 && (
            <p className="rinks-panels__lead">
              {lead.map(({ price, what }) => (
                <span key={`${price} ${what}`}>
                  {day && "Until "}
                  <strong>{price}</strong>
                  {what && ` ${what}`}
                </span>
              ))}
            </p>
          )}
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
      {rows.map(({ title, text, links, sign, short, end, warning }) => {
        const head = (
          <>
            <RinkSign name={sign} />
            <span>
              <b>{title}</b>
              {!warning && <small>{short ?? text}</small>}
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
                {warning && <Warning>{text}</Warning>}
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
