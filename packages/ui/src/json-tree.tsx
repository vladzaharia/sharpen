import { type ReactNode, useMemo } from "react";
import { CopyButton } from "./action-files.js";
import { CodeBlock } from "./readable-code.js";
import { Disclosure } from "./sections.js";

// Bound DOM size and recursion independently. Preserve all text through
// the literal source view when an export is too large to browse as a tree.
function inspect(source: string, depth: number) {
  if (!source.trim()) return "No JSON.";
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    return "Invalid JSON.";
  }
  let remaining = 600;
  function visit(value: unknown, level: number, name?: string): ReactNode {
    if (--remaining < 0 || level > 24) return null;
    // A long numeric identifier may already have rounded during parsing.
    // Show its original spelling rather than a different identifier.
    if (
      typeof value === "number" &&
      (!Number.isFinite(value) ||
        (Number.isInteger(value) && !Number.isSafeInteger(value)))
    )
      return null;
    if (value === null || typeof value !== "object") {
      return (
        <div key={name} className="ui-json-value">
          {name !== undefined && <span>{name}</span>}
          <code>{Object.is(value, -0) ? "-0" : JSON.stringify(value)}</code>
        </div>
      );
    }
    const array = Array.isArray(value);
    const keys = Object.keys(value);
    if (keys.length > remaining) return null;
    const children: ReactNode[] = [];
    for (const key of keys) {
      const node = visit(
        (value as Record<string, unknown>)[key],
        level + 1,
        array ? `Item ${Number(key) + 1}` : JSON.stringify(key),
      );
      if (node === null) return null;
      children.push(node);
    }
    const count = `${keys.length} ${array ? "item" : "key"}${keys.length === 1 ? "" : "s"}`;
    const title = (
      <span>
        {name ?? (array ? "Array" : "Object")}{" "}
        <span className="ui-data-count">{count}</span>
      </span>
    );
    if (!keys.length) return <div key={name}>{title}</div>;
    return (
      <Disclosure key={name} open={level < depth} summary={title}>
        <div className="ui-json-branch">{children}</div>
      </Disclosure>
    );
  }
  return visit(data, 0) ?? "Showing source.";
}
export function JsonTree({
  label,
  source,
  defaultDepth = 1,
}: {
  label: string;
  source: string;
  defaultDepth?: number;
}) {
  const tree = useMemo(
    () => inspect(source, defaultDepth),
    [source, defaultDepth],
  );
  const fallback = typeof tree === "string";
  return (
    <section className="ui-json-tree" aria-label={label}>
      <div className="ui-editor-tools">
        {fallback ? <p role="status">{tree}</p> : <strong>{label}</strong>}
        <CopyButton text={source} disabled={!source.trim()}>
          Copy JSON
        </CopyButton>
      </div>
      {fallback ? source.trim() && <CodeBlock>{source}</CodeBlock> : tree}
    </section>
  );
}
