import { type ReactNode, useId, useSyncExternalStore } from "react";
import { Pagination } from "./destinations.js";

export type BookPage = {
  id: string;
  title: string;
  content: ReactNode;
};

export function BookCover({
  title,
  edition,
  children,
}: {
  title: string;
  edition?: string;
  children?: ReactNode;
}) {
  return (
    <span className="ui-book-cover">
      <strong>{title}</strong>
      {children && (
        <span className="ui-book-illustration" aria-hidden>
          {children}
        </span>
      )}
      {edition && <span className="ui-book-edition">{edition}</span>}
    </span>
  );
}

const subscribe = () => () => {};
const interactive = () => true;
const staticDocument = () => false;

/** Render the whole text for static readers, search engines and print. */
export function Book({
  label,
  cover,
  pages,
  page,
  onPageChange,
  empty = "No pages.",
}: {
  label: string;
  cover?: ReactNode;
  pages: readonly BookPage[];
  page: number;
  onPageChange: (page: number) => void;
  empty?: string;
}) {
  const id = useId();
  const active = useSyncExternalStore(subscribe, interactive, staticDocument);
  if (!pages.length) return <p>{empty}</p>;
  const current =
    Number.isInteger(page) && page >= 1 && page <= pages.length ? page : 1;
  return (
    <section className="ui-book" aria-label={label}>
      <div className="ui-book-pages" data-paged={active || undefined}>
        {cover && <div className="ui-book-binding">{cover}</div>}
        <div className="ui-book-body">
          {pages.length > 1 && active && (
            <Pagination
              label={`${label} pages`}
              page={current}
              pageCount={pages.length}
              onPageChange={onPageChange}
            />
          )}
          <span className="sr-only" aria-live="polite" aria-atomic>
            {active &&
              `Page ${current} of ${pages.length}. ${pages[current - 1]?.title}`}
          </span>
          {pages.map(({ id: key, title, content }, i) => (
            <article
              key={key}
              aria-labelledby={`${id}-${i + 1}`}
              data-open={i + 1 === current || undefined}
            >
              <h3 id={`${id}-${i + 1}`}>{title}</h3>
              {content}
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
