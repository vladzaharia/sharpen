// One Escape closes one layer: the top one, also while focus is still under it.
// A layer that still waits for its styles leaves the ones under it alone.
// No server: the layers are bundled into an empty page.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium, firefox, webkit } from "./browsers.mjs";

const STYLES = "https://layers.test/question.css";
const LAYERS = `import { ConfirmDialog, Modal, Sheet } from "./layers";`;
// The side shell without its frame, stylesheets and router: the page says where the pane is.
const shell = {
  name: "shell",
  setup(on) {
    const stand = {
      "./frame":
        "export const useFrame = () => ({ pane: window.pane ?? null, quiet: null });",
      "./styles": "export const Styles = () => null;",
      "./side.css?url": 'export default "";',
      "../apps/page-actions": 'export { Sheet as PageSheet } from "./layers";',
    };
    on.onResolve(
      {
        filter:
          /^(\.\/(frame|styles|side\.css\?url)|\.\.\/apps\/page-actions)$/,
      },
      (asked) => ({
        path: asked.path,
        namespace: "stand",
      }),
    );
    on.onLoad({ filter: /./, namespace: "stand" }, (asked) => ({
      contents: stand[asked.path],
      resolveDir: `${import.meta.dirname}/../packages/ui/src`,
    }));
  },
};
const bundled = async (
  contents,
  { from = "packages/ui/src", imports = LAYERS, plugins = [] } = {},
) => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: `${import.meta.dirname}/../${from}`,
      loader: "tsx",
      contents: `
        import { Suspense, useState } from "react";
        import { createRoot } from "react-dom/client";
        ${imports}
        ${contents}
        createRoot(document.body.appendChild(document.createElement("div"))).render(<Page />);
      `,
    },
    bundle: true,
    write: false,
    plugins,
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
const both = await bundled(
  `
      // A link that opens both at once: the list, and the task over it.
      function Both() {
        return <Task title="Sub list" onClose={() => {}} over={
          <Task title="Nils" onClose={() => {}} footer={<button type="button">Add sub</button>}>
            <span />
          </Task>
        }>
          {/* What a screen reader is told of keeps the layer under this one open to the marking. */}
          <p aria-live="polite" />
        </Task>;
      }
      function Page() {
        const [, narrow] = useState(false);
        window.narrow = () => { window.pane = null; narrow(true); };
        return <Both />;
      }
`,
  {
    from: "web/shell",
    imports: `import { Task } from "./side";`,
    plugins: [shell],
  },
);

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

  // Both at once, as sheets from the start, and as a pane that a narrowed window turns into them.
  for (const wide of [false, true]) {
    const at = await browser.newPage();
    at.on("pageerror", (error) => errors.push(error.message));
    await at.setContent("<!doctype html><body></body>");
    if (wide)
      await at.evaluate(() => {
        window.pane = document.body.appendChild(document.createElement("div"));
      });
    await at.addScriptTag({ content: both });
    if (wide) {
      await at.getByRole("button", { name: "Add sub" }).waitFor();
      assert.equal(await at.getByRole("dialog").count(), 0, "Both in the pane");
      await at.evaluate(() => window.narrow());
    }
    const sheets = at.getByRole("dialog", { includeHidden: true });
    await sheets.nth(1).waitFor();
    // The marking is done a frame after a sheet stands.
    await at.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
    const how = wide ? "after narrowing" : "opened at once";
    assert.equal(
      await at.getByRole("button", { name: "Add sub" }).count(),
      1,
      `A screen reader keeps the upper sheet, ${how}`,
    );
    assert.equal(
      await at.getByRole("heading", { name: "Sub list" }).count(),
      0,
      `The sheet under it is not announced, ${how}`,
    );
    await at.close();
  }
  assert.deepEqual(errors, []);
  console.log("layers passed");
} finally {
  await browser.close();
}
