import { useMemo, useState } from "react";
import { Switch } from "./choices.js";

type Line = { old?: number; next?: number; text: string };

function lines(text: string) {
  return text ? text.replace(/\r\n?/g, "\n").split("\n") : [];
}

// Peel shared ends before computing the longest common subsequence. For
// very large middles, show a replacement instead of quadratic storage.
function compare(before: string, after: string) {
  const left = lines(before),
    right = lines(after);
  const result: Line[] = [];
  let a = 0,
    b = 0,
    endA = left.length,
    endB = right.length;
  function same() {
    result.push({ text: left[a] ?? "", old: ++a, next: ++b });
  }
  while (a < endA && b < endB && left[a] === right[b]) same();
  while (a < endA && b < endB && left[endA - 1] === right[endB - 1]) {
    endA--;
    endB--;
  }
  if (a === endA && b === endB) return [];
  const stride = endB - b + 1;
  const size = (endA - a + 1) * stride;
  const offset = a * stride + b;
  const matches = size <= 250_000 ? new Uint16Array(size) : undefined;
  if (matches) {
    for (let i = endA - 1; i >= a; i--) {
      for (let j = endB - 1; j >= b; j--) {
        const cell = i * stride + j - offset;
        matches[cell] =
          left[i] === right[j]
            ? 1 + (matches[cell + stride + 1] ?? 0)
            : Math.max(matches[cell + stride] ?? 0, matches[cell + 1] ?? 0);
      }
    }
  }
  while (a < endA || b < endB) {
    const cell = a * stride + b - offset;
    if (a < endA && b < endB && matches && left[a] === right[b]) same();
    else if (
      a < endA &&
      (!matches ||
        b === endB ||
        (matches[cell + stride] ?? 0) >= (matches[cell + 1] ?? 0))
    ) {
      result.push({ text: left[a] ?? "", old: ++a });
    } else result.push({ text: right[b] ?? "", next: ++b });
  }
  while (a < left.length) same();
  return result;
}

export function TextDiff({
  label,
  before,
  after,
  defaultChangesOnly = false,
}: {
  label: string;
  before: string;
  after: string;
  defaultChangesOnly?: boolean;
}) {
  const [only, setOnly] = useState(defaultChangesOnly);
  const rows = useMemo(() => compare(before, after), [before, after]);
  const added = rows.filter((row) => !row.old).length;
  const removed = rows.filter((row) => !row.next).length;
  return (
    <section aria-label={label} className="ui-text-diff">
      <div className="ui-editor-tools">
        <output>
          {rows.length ? `${added} added, ${removed} removed` : "No changes."}
        </output>
        {rows.length > 0 && (
          <Switch
            label="Changes only"
            checked={only}
            onCheckedChange={setOnly}
          />
        )}
      </div>
      {rows.length > 0 && (
        <div className="ui-diff-line" data-change="header" aria-hidden="true">
          <span aria-hidden>Old</span>
          <span aria-hidden>New</span>
          <span />
          <span>Text</span>
        </div>
      )}
      {rows.map((row) => {
        if (only && row.next && row.old) return null;
        const Mark = !row.old ? "ins" : !row.next ? "del" : "span";
        return (
          <div
            key={`${row.old}-${row.next}`}
            className="ui-diff-line"
            data-change={Mark}
          >
            <span aria-hidden>{row.old}</span>
            <span aria-hidden>{row.next}</span>
            <span aria-hidden>{!row.old ? "+" : !row.next ? "−" : " "}</span>
            <span aria-hidden className="ui-diff-position">
              {!row.old
                ? `New ${row.next}`
                : !row.next
                  ? `Old ${row.old}`
                  : `Line ${row.next}`}
            </span>
            <Mark>
              <span className="sr-only">
                {!row.old
                  ? `Added at ${row.next}`
                  : !row.next
                    ? `Removed from ${row.old}`
                    : `Line ${row.next}`}{" "}
              </span>
              <code>{row.text || " "}</code>
            </Mark>
          </div>
        );
      })}
    </section>
  );
}
