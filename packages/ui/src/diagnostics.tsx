import { type ReactNode, useState } from "react";
import { CopyButton } from "./action-files.js";
import { Switch } from "./choices.js";
import { Badge } from "./feedback.js";
import { SearchField } from "./input-fields.js";
import { CodeBlock } from "./readable-code.js";
import { Disclosure } from "./sections.js";

export type LogEntry = {
  time?: string;
  level?: "info" | "warning" | "error";
  text: string;
};
const names = { info: "Info", warning: "Warning", error: "Error" };
export function LogView({
  label,
  entries,
}: {
  label: string;
  entries: readonly LogEntry[];
}) {
  const [query, setQuery] = useState("");
  const filter = query.trim().toLocaleLowerCase();
  const lines = entries
    .map((item) =>
      [item.time, item.level && names[item.level], item.text]
        .filter((part) => part != null)
        .join(" "),
    )
    .filter((line) => line.toLocaleLowerCase().includes(filter));
  const text = lines.join("\n");
  const count = lines.length;
  return (
    <section aria-label={label} className="ui-log-view">
      <SearchField
        label={`Find in ${label}`}
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
      />
      <CodeBlock
        caption={
          <output>
            {!entries.length
              ? "No entries."
              : !count
                ? "No matches."
                : `${count} ${count === 1 ? "entry" : "entries"}`}
          </output>
        }
        actions={
          <CopyButton text={text} disabled={!count}>
            Copy output
          </CopyButton>
        }
      >
        {text}
      </CodeBlock>
    </section>
  );
}

export type TraceFrame = {
  id: string;
  name: string;
  file: string;
  line: number;
  column?: number;
  source?: string;
};
export function StackTrace({
  label,
  frames,
}: {
  label: string;
  frames: readonly TraceFrame[];
}) {
  if (!frames.length) return <p>No frames.</p>;
  return (
    <ol aria-label={label} className="ui-trace">
      {frames.map((frame) => {
        const title = (
          <span>
            <strong>{frame.name}</strong>{" "}
            <span className="ui-data-count">
              {frame.file}:{frame.line}
              {frame.column === undefined ? "" : `:${frame.column}`}
            </span>
          </span>
        );
        return (
          <li key={frame.id}>
            {frame.source === undefined ? (
              title
            ) : (
              <Disclosure summary={title}>
                <CodeBlock>{frame.source}</CodeBlock>
              </Disclosure>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export type TestResult = {
  id: string;
  name: string;
  outcome: "passed" | "failed" | "skipped";
  duration?: string;
  details?: ReactNode;
};
const states = { passed: "Passed", failed: "Failed", skipped: "Skipped" };
const tones = {
  passed: "success",
  failed: "error",
  skipped: "neutral",
} as const;
export function TestResults({
  label,
  results,
}: {
  label: string;
  results: readonly TestResult[];
}) {
  const [only, setOnly] = useState(false);
  const failures = results.filter((item) => item.outcome === "failed");
  const shown = only ? failures : results;
  return (
    <section aria-label={label} className="ui-test-results">
      <div className="ui-editor-tools">
        <output>
          {!results.length
            ? "No results."
            : `${results.length} ${results.length === 1 ? "test" : "tests"}, ${failures.length} failed`}
        </output>
        <Switch
          label="Failures only"
          checked={only}
          onCheckedChange={setOnly}
        />
      </div>
      {shown.length ? (
        <ul>
          {shown.map((item) => {
            const title = (
              <span className="ui-test-name">
                <strong>{item.name}</strong>
                {item.duration && (
                  <span className="ui-data-count">{item.duration}</span>
                )}
                <Badge tone={tones[item.outcome]}>{states[item.outcome]}</Badge>
              </span>
            );
            return (
              <li key={item.id}>
                {item.details != null ? (
                  <Disclosure summary={title}>{item.details}</Disclosure>
                ) : (
                  title
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        results.length > 0 && <p>No failures.</p>
      )}
    </section>
  );
}
