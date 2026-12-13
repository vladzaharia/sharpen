import { FileUp } from "lucide-react";
import {
  type ComponentProps,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "./buttons.js";
import { Field } from "./forms.js";
import { useControlRef, useFormReset } from "./input-state.js";
import { FileRow, fileKey, fileSize, UploadList } from "./upload-list.js";

type Native = Pick<
  ComponentProps<"input">,
  | "name"
  | "id"
  | "required"
  | "multiple"
  | "accept"
  | "capture"
  | "disabled"
  | "form"
  | "ref"
  | "aria-describedby"
  | "aria-invalid"
>;

type Options = Native & {
  label: string;
  drop?: boolean;
  preview?: boolean;
  maxFiles?: number;
  maxBytes?: number;
  validate?: (file: File) => string | null | undefined;
  files?: readonly File[];
  onFilesChange?: (files: File[]) => void;
  children?: (
    files: readonly File[],
    remove: (file: File) => void,
    replace: (file: File) => void,
  ) => ReactNode;
};

function matches(file: File, accept: string) {
  const types = accept
    .toLowerCase()
    .split(",")
    .map((type) => type.trim())
    .filter(Boolean);
  return (
    !types.length ||
    types.some((type) => {
      if (type.startsWith(".")) return file.name.toLowerCase().endsWith(type);
      const mime = file.type.toLowerCase();
      return type.endsWith("/*")
        ? mime.startsWith(type.slice(0, -1))
        : mime === type;
    })
  );
}

function problem(files: readonly File[], options: Options) {
  const { multiple, accept, maxBytes, maxFiles, validate } = options;
  const limit = multiple ? maxFiles : 1;
  if (limit != null && (!Number.isInteger(limit) || limit < 1))
    throw new RangeError("Use a positive file limit.");
  if (maxBytes != null && (!Number.isSafeInteger(maxBytes) || maxBytes < 0))
    throw new RangeError("Use a nonnegative byte limit.");
  if (limit && files.length > limit)
    return limit === 1 ? "Choose one file." : `Choose up to ${limit} files.`;
  const seen = new Set<string>();
  for (const file of files) {
    if (accept && !matches(file, accept))
      return `${file.name} is the wrong file type.`;
    if (maxBytes != null && file.size > maxBytes)
      return `${file.name} exceeds ${fileSize(maxBytes)}.`;
    const message = validate?.(file);
    if (message) return message;
    const key = fileKey(file);
    if (seen.has(key)) return `${file.name} is already selected.`;
    seen.add(key);
  }
}

// A drop or row removal must change the real field, including FormData and
// native validity. Never attempt to assign a path to the input's value.
function sync(input: HTMLInputElement, files: readonly File[]) {
  const selected = input.files;
  if (
    selected?.length === files.length &&
    files.every((file, i) => file === selected[i])
  )
    return;
  if (!files.length) {
    input.value = "";
    return;
  }
  const transfer = new DataTransfer();
  for (const file of files) transfer.items.add(file);
  input.files = transfer.files;
}

function Picker({
  drop,
  filled,
  onChoose,
  ...input
}: Native & {
  drop?: boolean;
  filled: boolean;
  onChoose: (files: File[], input: HTMLInputElement) => void;
}) {
  const [over, hover] = useState(false);
  const noun = input.multiple ? "files" : "file";
  const verb = filled ? (input.multiple ? "Add" : "Replace") : "Choose";
  return (
    <span
      className="button button--secondary ui-file-trigger"
      data-drop={drop || undefined}
      data-drag={over || undefined}
    >
      {drop && <FileUp size={20} aria-hidden />}
      <span aria-hidden>
        {verb}
        {drop ? " or drop" : ""} {noun}
      </span>
      <input
        {...input}
        type="file"
        onChange={(event) =>
          onChoose(
            Array.from(event.currentTarget.files ?? []),
            event.currentTarget,
          )
        }
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          const enabled = Boolean(
            drop && !event.currentTarget.matches(":disabled"),
          );
          event.dataTransfer.dropEffect = enabled ? "copy" : "none";
          hover(enabled);
        }}
        onDragLeave={() => hover(false)}
        onDrop={(event) => {
          event.preventDefault();
          hover(false);
          if (
            drop &&
            event.dataTransfer.files.length &&
            !event.currentTarget.matches(":disabled")
          )
            onChoose(Array.from(event.dataTransfer.files), event.currentTarget);
        }}
      />
    </span>
  );
}

export function FileInput(props: Options) {
  const {
    label,
    files,
    onFilesChange,
    drop,
    preview,
    maxFiles,
    maxBytes,
    validate,
    children,
    ref,
    ...input
  } = props;
  const field = useControlRef(ref);
  const replacement = useRef<HTMLInputElement>(null);
  const target = useRef<string | null>(null);
  const [draft, setDraft] = useState<File[]>([]);
  const current = files ?? draft;
  const [refusal, reject] = useState<string>();
  const message = refusal ?? problem(current, props);
  useLayoutEffect(() => {
    const node = field.current;
    if (!node) return;
    sync(node, current);
    node.setCustomValidity(message ?? "");
    if (message) node.dataset.invalid = message;
    else delete node.dataset.invalid;
  });
  function update(next: File[]) {
    target.current = null;
    if (field.current) field.current.setCustomValidity("");
    reject(undefined);
    setDraft(files === undefined ? next : []);
    onFilesChange?.(next);
  }
  useFormReset(field, () => update([]));
  function choose(picked: File[], node: HTMLInputElement, replaceKey?: string) {
    if (node.matches(":disabled")) return;
    const fresh = picked[0];
    if (
      replaceKey &&
      (!fresh || !current.some((file) => fileKey(file) === replaceKey))
    )
      return;
    const next =
      fresh && replaceKey
        ? current.map((file) => (fileKey(file) === replaceKey ? fresh : file))
        : input.multiple
          ? [...current, ...picked]
          : picked;
    const reason = problem(next, props);
    if (reason) {
      sync(node, current);
      reject(reason);
      node.focus();
      return;
    }
    sync(node, next);
    update(next);
  }
  function remove(file?: File) {
    const node = field.current;
    if (!node || node.matches(":disabled")) return;
    const next = file ? current.filter((item) => item !== file) : [];
    sync(node, next);
    update(next);
    node.focus();
  }
  function replace(file: File) {
    if (!replacement.current || field.current?.matches(":disabled")) return;
    target.current = fileKey(file);
    replacement.current.click();
  }
  const single = current[0];
  return (
    <fieldset className="ui-file-input" disabled={input.disabled}>
      <Field label={label} error={message}>
        <Picker
          {...input}
          ref={field}
          drop={drop}
          filled={Boolean(single)}
          onChoose={choose}
        />
      </Field>
      {single && children ? (
        <>
          {children(current, remove, replace)}
          <input
            hidden
            ref={replacement}
            type="file"
            accept={input.accept}
            capture={input.capture}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (!file || !target.current || !field.current) return;
              choose([file], field.current, target.current);
              field.current.focus();
            }}
          />
        </>
      ) : single && input.multiple ? (
        <UploadList
          label={label}
          items={current.map((file) => ({ file, state: "staged" }))}
          preview={preview}
          onRemove={remove}
        />
      ) : single ? (
        <FileRow file={single} preview={preview}>
          <Button onClick={() => remove()}>Clear</Button>
        </FileRow>
      ) : null}
      {message && !single && !input.required && (
        <Button onClick={() => remove()}>Clear</Button>
      )}
    </fieldset>
  );
}
