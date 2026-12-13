import { ChevronDown, ChevronUp } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { IconButton } from "./buttons.js";

/** Leave room for the start even when the requested suffix is too wide. */
function suffix(
  element: HTMLElement,
  value: string,
  count: number,
  width: number,
) {
  if (
    count < 1 ||
    !Number.isFinite(count) ||
    !Intl.Segmenter ||
    !element.firstChild
  )
    return "";
  const segments = new Intl.Segmenter(undefined, {
    granularity: "grapheme",
  }).segment(value);
  const range = element.ownerDocument.createRange();
  range.selectNodeContents(element.firstChild);
  let at = value.length;
  for (let i = 1; i <= count && at; i++) {
    const next = segments.containing(at - 1)?.index;
    if (!next) break;
    range.setStart(element.firstChild, next);
    if (range.getBoundingClientRect().width > width / 2) break;
    at = next;
  }
  return value.slice(at);
}

export function Truncate({
  children,
  label,
  keepEnd = 0,
  className = "",
}: {
  children: string;
  label: string;
  keepEnd?: number;
  className?: string;
}) {
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const value = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [tail, setTail] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  // Without scripting the full value wraps. Measure against the entire row
  // so widening it removes the toggle as soon as the text itself fits.
  useLayoutEffect(() => {
    const row = root.current;
    const text = value.current;
    const line = text?.parentElement;
    if (!row || !text || !line || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      text.setAttribute("data-measure", "");
      const clips =
        text.getBoundingClientRect().width > row.getBoundingClientRect().width;
      setTail(clips ? suffix(text, children, keepEnd, line.clientWidth) : null);
      text.removeAttribute("data-measure");
      if (!clips) {
        if (button.current === document.activeElement)
          text.focus({ preventScroll: true });
        setExpanded(false);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(line);
    document.fonts?.addEventListener("loadingdone", measure);
    return () => {
      observer.disconnect();
      document.fonts?.removeEventListener("loadingdone", measure);
    };
  }, [children, keepEnd]);

  const collapsed = tail !== null && !expanded;
  return (
    <span ref={root} className={`ui-truncate ${className}`}>
      <span className="ui-truncate-line">
        <span
          ref={value}
          tabIndex={-1}
          id={id}
          className="ui-truncate-value"
          data-clipped={collapsed || undefined}
        >
          {children}
        </span>
        {/* Splitting the text across flex items adds a newline to clipboard data. */}
        {collapsed && tail && <span aria-hidden="true" data-suffix={tail} />}
      </span>
      {tail !== null && (
        <IconButton
          ref={button}
          label={label}
          variant="quiet"
          aria-controls={id}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          onKeyDown={(event) => {
            if (expanded && event.key === "Escape") {
              event.stopPropagation();
              setExpanded(false);
            }
          }}
        >
          {expanded ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
        </IconButton>
      )}
    </span>
  );
}
