import { resolve } from "node:path";
import { type Plugin, parseAst } from "vite";

const root = resolve(import.meta.dirname, "..");
const HELPER = "/web/shell/sheets.ts";

type Node = { type: string; start: number; end: number } & Record<
  string,
  unknown
>;

function* walk(value: unknown): Generator<Node> {
  if (!value || typeof value !== "object") return;
  if (typeof (value as Node).type === "string") yield value as Node;
  for (const item of Object.values(value)) yield* walk(item);
}

/** A module of the pages whose stylesheets are fetched beside it, and whose later code waits for its own. */
function withStyles(code: string) {
  if (!code.includes(".css?url") && !code.includes("import(")) return;
  const sheets: string[] = [];
  const marks: { at: number; text: string }[] = [];
  for (const node of walk(parseAst(code))) {
    if (
      node.type === "ImportDeclaration" &&
      (node.source as { value: string }).value.endsWith(".css?url")
    )
      for (const { local } of node.specifiers as { local: { name: string } }[])
        sheets.push(`__sheet(${local.name});`);
    if (node.type === "ImportExpression")
      marks.push(
        { at: node.start, text: "__withSheets(" },
        { at: node.end, text: ")" },
      );
  }
  if (!sheets.length && !marks.length) return;
  let out = code;
  for (const { at, text } of marks.sort((a, b) => b.at - a.at))
    out = out.slice(0, at) + text + out.slice(at);
  return `${out}
import { sheet as __sheet, withSheets as __withSheets } from "${HELPER}";
${sheets.join("\n")}
`;
}

/** Brings the styles of a page's code with the code, see `web/shell/sheets.ts`. */
export function sheets(): Plugin {
  return {
    name: "sharpen-sheets",
    // After the build has written out what `import.meta.glob` stands for.
    enforce: "post",
    applyToEnvironment: (environment) => environment.name === "client",
    transform(code, id) {
      const [file = ""] = id.split("?");
      if (!file.startsWith(`${root}/web/`) || file.endsWith(HELPER)) return;
      const out = withStyles(code);
      // Every line stays where it was, so the map from before still holds.
      return out && { code: out, map: null };
    },
  };
}
