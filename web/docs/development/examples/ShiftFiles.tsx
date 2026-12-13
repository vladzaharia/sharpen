import { type ChatAttachment, Message, MessageComposer } from "@sharpen/ui";
import { useRef, useState } from "react";

export default function ShiftFiles() {
  const [draft, edit] = useState("");
  const [files, select] = useState<File[]>([]);
  const [pending, hold] = useState(false);
  const [error, report] = useState("");
  const [post, publish] = useState<{
    text: string;
    items: ChatAttachment[];
  }>({
    text: "Saturday list",
    items: [{ id: "kits", name: "Kits.txt", size: 18 }],
  });
  const revision = useRef(0);
  function cancel() {
    revision.current++;
    hold(false);
  }
  async function send(text: string, uploads: readonly File[]) {
    const id = ++revision.current;
    hold(true);
    report("");
    try {
      const items: ChatAttachment[] = [];
      for (const file of uploads) {
        if (!/\.txt$/i.test(file.name) || file.size > 4096) {
          report(`Replace ${file.name} with a text file up to 4 KB.`);
          return;
        }
        const content = await file.text();
        if (id !== revision.current) return;
        if (!content.trim()) {
          report(`${file.name} is empty.`);
          return;
        }
        items.push({
          name: file.name,
          size: file.size,
          id: `${file.lastModified}-${file.size}-${file.type}-${file.name}`,
        });
      }
      publish({ text, items });
      edit("");
      select([]);
    } catch {
      if (id === revision.current)
        report("Couldn’t read the attachment. Try again.");
    } finally {
      if (id === revision.current) hold(false);
    }
  }
  return (
    <div className="stack">
      <Message author="Kit desk" attachments={post.items}>
        {post.text}
      </Message>
      <MessageComposer
        label="Update for staff"
        value={draft}
        onValueChange={edit}
        uploads={{
          accept: ".txt",
          error,
          files,
          onFilesChange: (next) => {
            report("");
            select(next);
          },
        }}
        onSend={send}
        onCancel={cancel}
        pending={pending}
      />
    </div>
  );
}
