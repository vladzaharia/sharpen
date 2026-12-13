import { ChevronLeft, ChevronRight } from "lucide-react";
import { Children, type ComponentProps, type ReactNode } from "react";

export function Breadcrumbs({
  label = "Breadcrumbs",
  current,
  children,
  className = "",
  ...props
}: ComponentProps<"nav"> & { current: ReactNode; label?: string }) {
  return (
    <nav {...props} aria-label={label} className={`breadcrumbs ${className}`}>
      <ol>
        {Children.map(children, (link) =>
          link == null ? null : (
            <li>
              {link}
              <ChevronRight size={16} aria-hidden />
            </li>
          ),
        )}
        <li aria-current="page">{current}</li>
      </ol>
    </nav>
  );
}

type PageTarget =
  | { href: (page: number) => string; onPageChange?: never }
  | { href?: never; onPageChange: (page: number) => void };

export function Pagination({
  label = "Pages",
  page,
  pageCount,
  href,
  onPageChange,
  className = "",
  ...props
}: Omit<ComponentProps<"nav">, "children"> & {
  label?: string;
  page: number;
  pageCount: number;
} & PageTarget) {
  if (
    !Number.isSafeInteger(page) ||
    !Number.isSafeInteger(pageCount) ||
    page < 1 ||
    page > pageCount
  )
    return null;

  function control(
    target: number,
    name: string,
    content: ReactNode,
    numbered = false,
  ) {
    const disabled = target < 1 || target > pageCount;
    const attrs = {
      className: "button button--quiet",
      "aria-label": name,
      "aria-current": target === page ? ("page" as const) : undefined,
      "aria-disabled": disabled || undefined,
    };
    const key = numbered ? target : name;
    return href && !disabled ? (
      <a key={key} {...attrs} href={href(target)}>
        {content}
      </a>
    ) : (
      <button
        key={key}
        {...attrs}
        type="button"
        onClick={
          disabled || target === page ? undefined : () => onPageChange?.(target)
        }
      >
        {content}
      </button>
    );
  }

  const start = Math.max(1, Math.min(page - 1, pageCount - 2));
  return (
    <nav {...props} aria-label={label} className={`pagination ${className}`}>
      {control(
        page - 1,
        "Previous page",
        <ChevronLeft size={18} aria-hidden />,
      )}
      {Array.from({ length: Math.min(pageCount, 3) }, (_, index) => {
        const target = start + index;
        return control(target, `Page ${target} of ${pageCount}`, target, true);
      })}
      {control(page + 1, "Next page", <ChevronRight size={18} aria-hidden />)}
    </nav>
  );
}
