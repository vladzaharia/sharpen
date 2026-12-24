type Node = Record<string, unknown> & { type?: number };

function walk(node: unknown, visit: (part: Node) => void) {
  if (!node || typeof node !== "object") return;
  const part = node as Node & { components?: unknown[]; accessory?: unknown };
  visit(part);
  if (Array.isArray(part.components))
    for (const child of part.components) walk(child, visit);
  walk(part.accessory, visit);
}

/** The text lines and controls of a message. */
export function partsOf(message: unknown) {
  const lines: string[] = [];
  const controls: Node[] = [];
  const components = (message as { components?: unknown[] } | null | undefined)
    ?.components;
  for (const component of Array.isArray(components) ? components : [])
    walk(component, (part) => {
      if (part.type === 10)
        lines.push(...String(part.content ?? "").split("\n"));
      if (part.type === 2 || (part.type && part.type >= 3 && part.type <= 8))
        controls.push(part);
    });
  return { lines, controls };
}

/** One kind of message: its first line and its controls, without the numbers and ids a test fills in. */
export function kindOf(message: unknown) {
  const { lines, controls } = partsOf(message);
  const labels = controls.map((control) => String(control.label ?? ""));
  return `${(lines[0] ?? "").replace(/<[^>]*>/g, "").replace(/\d+/g, "N")}|${labels.join(",")}`;
}

export function renderMessage(message: unknown) {
  const { lines, controls } = partsOf(message);
  const shown = controls.map((control) =>
    control.type === 2
      ? `[${String(control.label ?? "")}] ${String(control.custom_id ?? control.url ?? "")}`
      : `(select ${String(control.custom_id ?? "")}: ${((control.options as Node[] | undefined) ?? []).map((option) => String(option.label)).join(" | ")})`,
  );
  return [...lines, "", ...shown].join("\n");
}

const PRIVATE = 64;
const WAYS = new Set([
  "Back",
  "Next",
  "Calendar",
  "Training",
  "My plan",
  "Hone+",
  "Everything",
]);
/** The private place in a server and in a direct message. */
const PLACE = /^tm:(me|dm):/;

/** The ways around the private place: the last row of a message only its reader sees, made of nothing else.
 * A change in place carries no flag, so there the ids of the private place tell. */
function waysOf(message: unknown): Set<unknown> {
  const { flags = 0, components } = (message ?? {}) as {
    flags?: number;
    components?: unknown[];
  };
  if (!Array.isArray(components)) return new Set();
  const end = components.at(-1) as Node | undefined;
  const last =
    end?.type === 17 ? (end.components as Node[] | undefined)?.at(-1) : end;
  const buttons = (last?.components as Node[] | undefined) ?? [];
  return last?.type === 1 &&
    buttons.every(
      ({ type, label, custom_id }) =>
        type === 2 &&
        WAYS.has(String(label)) &&
        (flags & PRIVATE || PLACE.test(String(custom_id))),
    )
    ? new Set(buttons)
    : new Set();
}

/** No control appears on more than a quarter of the message kinds. The ways around the private place are not counted. */
export function aggregateViolations(all: unknown[]) {
  const found: string[] = [];
  const counts = new Map<string, number>();
  const messages = [...new Map(all.map((m) => [kindOf(m), m])).values()];
  for (const message of messages) {
    const ways = waysOf(message);
    const keys = new Set(
      partsOf(message)
        .controls.filter((control) => !ways.has(control))
        .map((control) => String(control.label ?? ""))
        .filter(Boolean),
    );
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const [label, count] of counts)
    if (count > messages.length / 4)
      found.push(
        `control on more than a quarter of message kinds: ${label} (${count} of ${messages.length})`,
      );
  return found;
}
