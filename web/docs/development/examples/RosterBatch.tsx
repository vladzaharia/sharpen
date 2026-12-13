import {
  Button,
  FileInput,
  Form,
  Inline,
  type UploadItem,
  UploadList,
} from "@sharpen/ui";
import { useCallback, useEffect, useRef, useState } from "react";

export default function RosterBatch() {
  const [items, change] = useState<UploadItem[]>([]);
  const readers = useRef(new Map<File, FileReader>()).current;
  const stop = useCallback(() => {
    for (const reader of readers.values()) reader.abort();
    readers.clear();
  }, [readers]);
  useEffect(() => stop, [stop]);

  function set(item: UploadItem) {
    change((list) => list.map((row) => (row.file === item.file ? item : row)));
  }

  function read(file: File) {
    if (readers.has(file)) return;
    const reader = new FileReader();
    readers.set(file, reader);
    function update(item: UploadItem) {
      if (readers.get(file) !== reader) return;
      if (item.state !== "pending") readers.delete(file);
      set(item);
    }
    function progress(loaded: number) {
      update({ file, state: "pending", label: `Reading ${file.name}`, loaded });
    }
    progress(0);
    reader.onprogress = (event) => progress(event.loaded);
    reader.onerror = () =>
      update({
        file,
        state: "failed",
        error: new Error("Could not read this file."),
      });
    reader.onload = () => {
      const [header, ...lines] = String(reader.result).trim().split(/\r?\n/);
      if (header?.toLowerCase() !== "name,number") {
        update({
          file,
          state: "failed",
          error: new Error("Expected name,number in the first row."),
          replace: true,
        });
        return;
      }
      const count = lines.filter((line) => line.trim()).length;
      update({
        file,
        state: "complete",
        result: `${count} ${count === 1 ? "row" : "rows"} read`,
      });
    };
    reader.readAsText(file);
  }

  const staged = items.filter((item) => item.state === "staged");
  return (
    <Form
      className="stack"
      onReset={stop}
      onSubmit={(event) => {
        event.preventDefault();
        for (const item of staged) read(item.file);
      }}
    >
      <FileInput
        label="Up to 3 CSV files"
        name="rosters"
        multiple
        drop
        required
        maxFiles={3}
        maxBytes={2_000_000}
        accept=".csv"
        files={items.map((item) => item.file)}
        onFilesChange={(files) =>
          change((current) =>
            files.map(
              (file) =>
                current.find((item) => item.file === file) ?? {
                  file,
                  state: "staged",
                },
            ),
          )
        }
      >
        {(_, remove, replace) => (
          <UploadList
            label="Selected rosters"
            items={items}
            onRemove={remove}
            onReplace={replace}
            onRetry={read}
            onCancel={(file) => {
              readers.get(file)?.abort();
              readers.delete(file);
              set({ file, state: "staged" });
            }}
          />
        )}
      </FileInput>
      <Inline>
        <Button
          type="submit"
          variant="primary"
          aria-disabled={items.length > 0 && !staged.length}
        >
          Read files
        </Button>
        <Button type="reset">Reset</Button>
      </Inline>
    </Form>
  );
}
