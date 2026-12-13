import { Button, CodeBlock, CopyButton, InlineCode } from "@sharpen/ui";
import { useRef } from "react";

const roster = [
  "number,name,position",
  "7,Alex Lee,Left wing",
  "21,Jamie Park,Center",
  "9,Rae Cruz,Right wing",
].join("\n");

export default function CopyRoster() {
  const code = useRef<HTMLElement>(null);

  function select() {
    if (code.current) window.getSelection()?.selectAllChildren(code.current);
  }

  return (
    <CodeBlock
      ref={code}
      caption={<InlineCode>line-one.csv</InlineCode>}
      actions={
        <div className="actions">
          <Button variant="quiet" onClick={select}>
            Select code
          </Button>
          <CopyButton text={roster}>Copy CSV</CopyButton>
        </div>
      }
    >
      {roster}
    </CodeBlock>
  );
}
