import { writeFileSync } from "node:fs";
import {
  aggregateViolations,
  kindOf,
  renderMessage,
} from "./message-aggregate";

/** Collects every message the whole suite builds (test/setup.ts puts them in each test's meta), checks the rules that need the whole set, and writes MESSAGE_DUMP (a path) as one section per message kind. */
export default class MessageReporter {
  onTestRunEnd(
    modules: ReadonlyArray<{
      children: {
        allTests(): Iterable<{
          meta(): { messages?: string[]; violations?: string[] };
        }>;
      };
    }>,
  ) {
    const all = new Set<string>();
    const broken = new Set<string>();
    for (const module of modules)
      for (const test of module.children.allTests()) {
        const meta = test.meta();
        for (const message of meta.messages ?? []) all.add(message);
        for (const violation of meta.violations ?? []) broken.add(violation);
      }
    const messages = [...all].map((json) => JSON.parse(json));
    const path = process.env.MESSAGE_DUMP;
    if (path) {
      const kinds = new Map<string, string>();
      for (const message of messages) {
        const text = renderMessage(message);
        const kind = kindOf(message);
        if (!kinds.has(kind)) kinds.set(kind, text);
      }
      writeFileSync(
        path,
        `# Discord messages from the suite\n\n${messages.length} distinct messages, ${kinds.size} kinds.\n\n${[
          ...kinds.values(),
        ]
          .map((text, at) => `## ${at + 1}\n\n\`\`\`\n${text}\n\`\`\``)
          .join("\n\n")}\n`,
      );
    }
    // A run of one file or a filter sees too few messages for shares to mean anything.
    if (messages.length >= 400)
      for (const line of aggregateViolations(messages)) broken.add(line);
    if (broken.size > 0) {
      console.error(`Discord message rules over ${messages.length} messages:`);
      for (const line of broken) console.error(`  ${line}`);
      process.exitCode = 1;
    }
  }
}
