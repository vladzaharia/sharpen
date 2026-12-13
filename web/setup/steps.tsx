import { Crest, clubCrest } from "../brand";
import { useWorkspace } from "../workspace";
import type { Page, PageKey } from "./data";

export function Steps({ pages, at }: { pages: Page[]; at: PageKey }) {
  const { server } = useWorkspace();
  const current = pages.findIndex((page) => page.key === at);
  const span = 100 / Math.max(1, pages.length);
  return (
    <aside className="setup-progress" aria-label="Setup progress">
      <div className="setup-position">
        {server && (
          <div className="setup-crest" aria-hidden>
            <Crest
              team={clubCrest({ name: server.name, logo: server.icon })}
              size={48}
              decorative
            />
            {current >= 0 && (
              <svg
                className="setup-ring"
                aria-hidden
                viewBox="0 0 100 100"
                focusable="false"
              >
                {pages.map((page, i) => (
                  <circle
                    key={page.key}
                    cx="50"
                    cy="50"
                    r="46"
                    pathLength="100"
                    strokeDasharray={`${span - 3} ${100 - span + 3}`}
                    strokeDashoffset={-span * i - 1.5}
                    data-progress={
                      i < current
                        ? "done"
                        : i === current
                          ? "current"
                          : undefined
                    }
                  />
                ))}
              </svg>
            )}
          </div>
        )}
        <div>
          <strong>Server setup</strong>
          {current >= 0 && (
            <p>
              Step {current + 1} of {pages.length}
            </p>
          )}
        </div>
      </div>
      {current >= 0 && (
        <ol className="setup-steps" aria-label="Setup">
          {pages.map((page, index) => (
            <li
              key={page.key}
              className="setup-step"
              data-done={index < current || undefined}
              aria-current={index === current ? "step" : undefined}
            >
              {page.title}
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
