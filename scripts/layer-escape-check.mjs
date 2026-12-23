// One Escape closes one layer: the top one, also while focus is still under it.
// No server: the two layers are bundled into an empty page.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium, firefox, webkit } from "playwright";

const {
  outputFiles: [bundle],
} = await build({
  stdin: {
    resolveDir: `${import.meta.dirname}/../packages/ui/src`,
    loader: "tsx",
    contents: `
      import { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { Modal, Sheet } from "./layers";
      // Siblings, not nested: the sheet does not know the question is over it.
      function Page() {
        const [sheet, setSheet] = useState(true);
        const [question, setQuestion] = useState(false);
        return <>
          {sheet && <Sheet title="Pair" onClose={() => setSheet(false)}>
            <button type="button" onClick={() => setQuestion(true)}>Ask</button>
          </Sheet>}
          {question && <Modal title="Question" onClose={() => setQuestion(false)}>
            <button type="button">Keep</button>
          </Modal>}
        </>;
      }
      createRoot(document.body.appendChild(document.createElement("div"))).render(<Page />);
    `,
  },
  bundle: true,
  write: false,
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
});

const engine = { chromium, firefox, webkit }[
  process.env.SHARPEN_BROWSER || "chromium"
];
const browser = await engine.launch();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setContent("<!doctype html><body></body>");
  await page.addScriptTag({ content: bundle.text });
  const pair = page.getByRole("dialog", { name: "Pair", includeHidden: true });
  const question = page.getByRole("dialog", { name: "Question" });
  const ask = page.locator("button", { hasText: "Ask" });
  await ask.press("Enter"); // No styles here: a press would miss.
  await question
    .getByRole("button", { name: "Keep" })
    .and(page.locator(":focus"))
    .waitFor();
  await ask.focus();
  assert.ok(await ask.evaluate((node) => node === document.activeElement));
  await page.keyboard.press("Escape");
  await question.waitFor({ state: "detached" });
  assert.equal(await pair.count(), 1, "The layer underneath stays open");
  await page.keyboard.press("Escape");
  await pair.waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
  console.log("layer escape passed");
} finally {
  await browser.close();
}
