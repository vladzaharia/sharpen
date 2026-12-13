import {
  type LogEntry,
  LogView,
  Stack,
  StackTrace,
  type TestResult,
  TestResults,
  type TraceFrame,
} from "@sharpen/ui";

const frames: TraceFrame[] = [
  {
    id: "check",
    name: "checkNumber",
    file: "roster.ts",
    line: 17,
    column: 8,
    source: "return used.has(number)",
  },
  {
    id: "import",
    name: "readRoster",
    file: "csv.ts",
    line: 42,
    source: "checkNumber(row.jersey)",
  },
];
const results: TestResult[] = [
  { id: "names", name: "Player names", outcome: "passed", duration: "2 ms" },
  {
    id: "numbers",
    name: "Unique numbers",
    outcome: "failed",
    duration: "3 ms",
    details: (
      <Stack>
        <p>Two players wear 14.</p>
        <StackTrace label="Duplicate number" frames={frames} />
      </Stack>
    ),
  },
  { id: "lines", name: "Lines", outcome: "skipped" },
];
const entries: LogEntry[] = [
  { time: "10:12", level: "info", text: "18 players" },
  { time: "10:12", level: "warning", text: "Captain missing" },
  { time: "10:13", level: "error", text: "Number 14 repeated" },
];

export default function RosterChecks() {
  return (
    <Stack>
      <TestResults label="Roster checks" results={results} />
      <LogView label="roster log" entries={entries} />
    </Stack>
  );
}
