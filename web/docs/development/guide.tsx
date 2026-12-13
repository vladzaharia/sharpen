import { Button, ComponentProvider, toast } from "@sharpen/ui";
import { ChevronRight, Copy } from "lucide-react";
import { type ComponentType, useEffect, useState } from "react";
import type { Example, Sources } from "./catalog";

let request = 0;
async function copySource(target: HTMLElement) {
  const current = ++request;
  try {
    await navigator.clipboard.writeText(target.textContent ?? "");
    if (current !== request || !target.isConnected) return;
    toast("Copied.", "success", "source");
  } catch {
    if (current !== request || !target.isConnected) return;
    const selection = window.getSelection();
    selection?.selectAllChildren(target);
    toast(
      selection ? "Code selected. Copy it manually." : "Copy failed.",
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
      <Copy size={17} aria-hidden />
      Copy<span className="sr-only"> {file}</span>
    </Button>
  );
}

export type Gallery = {
  examples: readonly Example[];
  previews: Record<string, ComponentType | null>;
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
      {examples.map(({ id, title, file, usage, api, types }) => {
        const Preview = previews[file];
        const sourceId = `source-${id}`;
        const codeId = `code-${id}`;
        const reference = { ...api, ...types };
        const exports = Object.keys(api);
        const links = exports.length > 0 ? exports : Object.keys(reference);
        return (
          <section className="kit-example" key={id}>
            <h2 id={id} tabIndex={-1}>
              {title}
            </h2>
            {Preview ? (
              <>
                {links.length > 0 && (
                  <nav className="kit-names" aria-label={`${title} API`}>
                    {links.map((name) => (
                      <a key={name} href={`#${name}`}>
                        {name}
                      </a>
                    ))}
                  </nav>
                )}
                <fieldset disabled={!active} aria-labelledby={id}>
                  <Preview />
                </fieldset>
              </>
            ) : (
              <>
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
            <details className="kit-source">
              <summary>
                <ChevronRight size={17} aria-hidden />
                Source and API<span className="sr-only"> for {title}</span>
              </summary>
              <div className="kit-detail">
                <div className="spread">
                  <a id={sourceId} href={`#${sourceId}`}>
                    {file}
                  </a>
                  {active && <CopyButton file={file} target={codeId} />}
                </div>
                <pre>
                  <code data-source={file} id={codeId}>
                    {sources[file]}
                  </code>
                </pre>
                {related &&
                  (file === "main.tsx" || file === "GameReply.tsx") && (
                    <a data-related="" href={related.href}>
                      {related.file}
                    </a>
                  )}
                {Preview && <p>{usage}</p>}
                <dl>
                  {Object.entries(reference).map(([name, info]) => (
                    <div key={name}>
                      <dt>
                        <a id={name} href={`#${name}`}>
                          {name}
                        </a>
                      </dt>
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
