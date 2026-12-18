import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import postcss from "postcss";

const here = import.meta.dirname;
const read = (path) => readFileSync(join(here, path), "utf8");

export async function trainingClient(options, ui) {
  const browser = await build({
    ...options,
    entryPoints: [join(here, "client.tsx")],
    plugins: [
      {
        name: "guide-lesson",
        setup(builder) {
          // The lesson imports the workspace controls. Use the Guide's packed
          // controls for both imports and fold the lesson CSS into its one hash.
          builder.onResolve(
            { filter: /^(?:@sharpen\/ui|(?:\.\.\/)+packages\/ui\/src)$/ },
            () => ({
              path: join(ui.directory, "dist/index.js"),
            }),
          );
          builder.onLoad(
            { filter: /\/apps\/hone\/lesson\/styles\.tsx$/ },
            () => ({
              contents: "export const LessonStyles = () => null;",
            }),
          );
        },
      },
    ],
  });
  // The two-way lesson switch uses the apps' segmented control.
  const styles = postcss.parse(read("../../styles.css"));
  const segments = [];
  styles.walkRules(/\.segmented\b/, (rule) => {
    if (rule.parent.type === "atrule" && rule.parent.params === "components")
      segments.push(rule.toString());
  });
  return {
    code: browser.outputFiles[0].contents,
    styles: ui.stylesFor(new Set(["inputs", "display", "media", "actions"])),
    css: [
      `@layer components {${segments.join("\n")}}`,
      read("../../apps/hone/lesson/lesson.css"),
      read("training.css"),
    ].join("\n"),
  };
}
