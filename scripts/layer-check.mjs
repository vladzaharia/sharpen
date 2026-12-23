// One Escape closes one layer: the top one, also while focus is still under it.
// A layer that still waits for its styles leaves the ones under it alone.
// No server: the layers are bundled into an empty page.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium, firefox, webkit } from "./browsers.mjs";

const STYLES = "https://layers.test/question.css";
const bundled = async (contents) => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: `${import.meta.dirname}/../packages/ui/src`,
      loader: "tsx",
      contents: `
        import { Suspense, useState } from "react";
        import { createRoot } from "react-dom/client";
        import { ConfirmDialog, Modal, Sheet } from "./layers";
        ${contents}
        createRoot(document.body.appendChild(document.createElement("div"))).render(<Page />);
      `,
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  return outputFiles[0].text;
};
const siblings = await bundled(`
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
`);
const waiting = await bundled(`
      function Add() {
        const [question, setQuestion] = useState(false);
        return <Sheet title="Add" onClose={() => {}}>
          <button type="button" onClick={() => setQuestion(true)}>Post</button>
          {question && <ConfirmDialog title="Question" confirm="Accept" onConfirm={() => {}} onClose={() => setQuestion(false)}>
            <link rel="stylesheet" href="${STYLES}" precedence="screens" />
          </ConfirmDialog>}
        </Sheet>;
      }
      function Page() {
        const [add, setAdd] = useState(false);
        return <Suspense fallback="Loading">
          <Sheet title="Tonight" onClose={() => {}}>
            <button type="button" onClick={() => setAdd(true)}>Open</button>
          </Sheet>
          {add && <Add />}
        </Suspense>;
      }
`);

const engine = { chromium, firefox, webkit }[
  process.env.SHARPEN_BROWSER || "chromium"
];
const browser = await engine.launch();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setContent("<!doctype html><body></body>");
  await page.addScriptTag({ content: siblings });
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

  const slow = await browser.newPage();
  slow.on("pageerror", (error) => errors.push(error.message));
  let arrive;
  const asked = new Promise((resolve) => {
    slow.route(STYLES, (route) => {
      arrive = () => route.fulfill({ contentType: "text/css", body: "" });
      resolve();
    });
  });
  await slow.setContent("<!doctype html><body></body>");
  await slow.addScriptTag({ content: waiting });
  const dialog = (name) => slow.getByRole("dialog", { name });
  await slow.locator("button", { hasText: "Open" }).press("Enter");
  await dialog("Add").waitFor();
  const post = slow.locator("button", { hasText: "Post" });
  await post.press("Enter");
  await asked;
  assert.equal(
    await dialog("Add").count(),
    1,
    "The sheet stays while it waits",
  );
  assert.ok(await post.evaluate((node) => node === document.activeElement));
  await arrive();
  await dialog("Question").getByRole("button", { name: "Accept" }).waitFor();
  assert.equal(await dialog("Add").count(), 0, "Only the top one is announced");
  assert.equal(await dialog("Tonight").count(), 0);
  assert.deepEqual(errors, []);
  console.log("layers passed");
} finally {
  await browser.close();
}
