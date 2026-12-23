import { Button, ComponentProvider, toast } from "@sharpen/ui";
import { Copy } from "lucide-react";
import { type ComponentType, useEffect, useState } from "react";
import type { Example, Sources } from "./catalog";
import { components } from "./components";

let request = 0;
async function copySource(target: HTMLElement) {
  const current = ++request;
  try {
    await navigator.clipboard.writeText(target.textContent ?? "");
    if (current !== request || !target.isConnected) return;
    toast("Copied", "success", "source");
  } catch {
    if (current !== request || !target.isConnected) return;
    const selection = window.getSelection();
    selection?.selectAllChildren(target);
    toast(
      selection ? "Code selected. Copy it yourself." : "Copy failed",
      "neutral",
      "source",
    );
  }
}

function watchCopyCommands() {
  function handle(event: Event) {
    if (
      "command" in event &&
      event.command === "--copy" &&
      event.target instanceof HTMLElement &&
      event.target.matches("code[data-source]")
    ) {
      void copySource(event.target);
    }
  }
  document.addEventListener("command", handle, true);
  return () => document.removeEventListener("command", handle, true);
}

function CopyButton({ file, target }: { file: string; target: string }) {
  return (
    <Button
      variant="quiet"
      {...{ command: "--copy", commandfor: target }}
      onClick={() => {
        if ("CommandEvent" in window) return;
        const element = document.getElementById(target);
        if (element) void copySource(element);
      }}
    >
      <Copy size={20} aria-hidden />
      Copy<span className="sr-only"> {file}</span>
    </Button>
  );
}

export type Gallery = {
  examples: readonly Example[];
  previews: Record<string, ComponentType>;
  sources: Sources;
  related?: { href: string; file: string };
};

export function Guide({ examples, previews, sources, related }: Gallery) {
  const [active, setActive] = useState(false);
  useEffect(() => {
    setActive(true);
    return watchCopyCommands();
  }, []);

  return (
    <ComponentProvider>
      {examples.map((example) => {
        const { id, title, file, usage, api, types } = example;
        const Preview = previews[file];
        if (!Preview) throw new Error(`Missing preview for ${file}`);
        const sourceId = `source-${id}`;
        const codeId = `code-${id}`;
        const reference = { ...api, ...types };
        const names = components(example);
        const setup = id === "setup";
        return (
          <section className="kit-example" key={id}>
            {setup && (
              <>
                <h2 id={id} tabIndex={-1}>
                  {title}
                </h2>
                <p>{usage}</p>
                <div className="kit-install">
                  <code data-source="package.json" id="dependency">
                    {sources["package.json"]}
                  </code>
                  {active && (
                    <CopyButton file="package.json" target="dependency" />
                  )}
                </div>
              </>
            )}
            {names.length > 0 && (
              <div className="kit-names">
                {names.map((name) => (
                  <div className="kit-topic" key={name}>
                    <h2 id={name} tabIndex={-1}>
                      <a href={`#${name}`}>{name}</a>
                    </h2>
                    <a href={setup ? "#setup" : "#main"}>
                      {setup ? "Setup" : "All in this group"}
                    </a>
                    <div className="kit-install">
                      <code
                        data-source={`import-${name}`}
                        id={`import-${name}`}
                      >
                        {`import { ${name} } from "@sharpen/ui";`}
                      </code>
                      {active && (
                        <CopyButton
                          file={`${name} import`}
                          target={`import-${name}`}
                        />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <h3 id={setup ? "starter" : id} tabIndex={-1}>
              {setup ? "Game reply" : title}
            </h3>
            <fieldset
              disabled={!active}
              aria-labelledby={setup ? "starter" : id}
            >
              <Preview />
            </fieldset>
            <details className="kit-source">
              <summary>
                <span>
                  Source<span className="sr-only"> for {title}</span>
                </span>
              </summary>
              <div className="kit-detail">
                <a id={sourceId} href={`#${sourceId}`}>
                  {file}
                </a>
                <div className="kit-code">
                  <pre>
                    <code data-source={file} id={codeId}>
                      {sources[file]}
                    </code>
                  </pre>
                  {active && <CopyButton file={file} target={codeId} />}
                </div>
                {related &&
                  (file === "main.tsx" || file === "GameJobs.tsx") && (
                    <a data-related="" href={related.href}>
                      {related.file}
                    </a>
                  )}
              </div>
            </details>
            <details className="kit-source">
              <summary>
                <span>
                  API<span className="sr-only"> for {title}</span>
                </span>
              </summary>
              <div className="kit-detail">
                {!setup && <p>{usage}</p>}
                <dl className="defs">
                  {Object.entries(reference).map(([name, info]) => (
                    <div key={name}>
                      {names.includes(name) ? (
                        <dt>{name}</dt>
                      ) : (
                        <dt id={name} tabIndex={-1}>
                          {name}
                        </dt>
                      )}
                      <dd>{info}</dd>
                    </div>
                  ))}
                </dl>
                <a href={`#${id}`}>Back to {title}</a>
              </div>
            </details>
          </section>
        );
      })}
    </ComponentProvider>
  );
}
