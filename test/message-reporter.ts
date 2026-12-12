import { writeFileSync } from "node:fs";
import type { TestModule, TestSpecification, Vitest } from "vitest/node";
import {
  aggregateViolations,
  kindOf,
  renderMessage,
} from "./message-aggregate";

/** Collects every message the whole suite builds (test/setup.ts puts them in each test's meta), checks the rules that need the whole set, and writes MESSAGE_DUMP (a path) as one section per message kind. */
export default class MessageReporter {
  private ctx?: Vitest;
  private suite = new Set<string>();
  private complete = false;

  async onInit(ctx: Vitest) {
    this.ctx = ctx;
    this.suite = new Set(
      (await ctx.globTestSpecifications()).map((spec) => spec.taskId),
    );
  }

  onTestRunStart(specifications: ReadonlyArray<TestSpecification>) {
    this.complete =
      !this.ctx?.getGlobalTestNamePattern() &&
      !this.ctx?.config.tagsFilter?.length &&
      specifications.length === this.suite.size &&
      specifications.every(
        (spec) =>
          this.suite.has(spec.taskId) &&
          !spec.testLines?.length &&
          !spec.testNamePattern &&
          !spec.testIds?.length &&
          !spec.testNames?.length &&
          !spec.testTagsFilter?.length,
      );
  }

  onTestRunEnd(modules: ReadonlyArray<TestModule>) {
    const all = new Set<string>();
    for (const module of modules)
      for (const test of module.children.allTests()) {
        const meta = test.meta();
        for (const message of meta.messages ?? []) all.add(message);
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
    // Shares are meaningful over the healthy suite, including after CI merges its shards.
    if (!this.complete || modules.length !== this.suite.size) return;
    const broken = aggregateViolations(messages);
    if (broken.length > 0) {
      console.error(`Discord message rules over ${messages.length} messages:`);
      for (const line of broken) console.error(`  ${line}`);
      process.exitCode = 1;
    }
  }
}
