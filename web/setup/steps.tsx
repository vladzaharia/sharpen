import type { Page, PageKey } from "./data";

/** Where the person is in the flow: a bar per page, filled up to the current one. */
export function Steps({ pages, at }: { pages: Page[]; at: PageKey }) {
  const current = pages.findIndex((page) => page.key === at);
  return (
    <ol className="setup-steps" aria-label="Setup">
      {pages.map((page, index) => (
        <li
          key={page.key}
          className="setup-step"
          data-state={
            index < current ? "done" : index === current ? "current" : "todo"
          }
          aria-current={index === current ? "step" : undefined}
        >
          <span className="setup-step__bar" aria-hidden />
          <span className="setup-step__label">{page.title}</span>
        </li>
      ))}
    </ol>
  );
}
