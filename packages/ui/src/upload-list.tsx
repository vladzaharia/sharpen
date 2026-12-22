import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "./buttons.js";
import { Progress } from "./progress.js";
import { Failure } from "./states.js";

export type UploadItem = { file: File } & (
  | { state: "staged" }
  | { state: "pending"; loaded?: number; label?: string }
  | { state: "failed"; error: Error; replace?: boolean }
  | { state: "complete"; result?: string }
);

export function fileKey(file: File) {
  return JSON.stringify([file.name, file.size, file.lastModified]);
}

export function fileSize(bytes: number) {
  if (bytes < 1000) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const unit = bytes >= 1_000_000 ? 1_000_000 : 1000;
  return `${Number((bytes / unit).toFixed(1))} ${unit === 1000 ? "KB" : "MB"}`;
}

// Restrict previews to small raster files. Releasing a row also releases its
// data URL. Aborting the reader keeps an old selection out of a new preview.
function Thumbnail({ file }: { file: File }) {
  const [image, show] = useState<{ file: File; src: string }>();
  const allowed =
    file.size <= 4_000_000 && /^image\/(png|jpeg|webp)$/.test(file.type);
  useEffect(() => {
    show(undefined);
    if (!allowed) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") show({ file, src: reader.result });
    };
    reader.readAsDataURL(file);
    return () => {
      reader.onload = null;
      if (reader.readyState === FileReader.LOADING) reader.abort();
    };
  }, [file, allowed]);
  return allowed ? (
    <span className="ui-file-preview" aria-hidden>
      {image?.file === file && (
        <img
          alt=""
          width={56}
          height={56}
          src={image.src}
          onError={() => show(undefined)}
        />
      )}
    </span>
  ) : null;
}

export function FileRow({
  file,
  preview,
  children,
}: {
  file: File;
  preview?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="ui-file-row">
      <div>
        {preview && <Thumbnail file={file} />}
        <div>
          <strong dir="auto">{file.name}</strong>
          <span>{fileSize(file.size)}</span>
        </div>
      </div>
      {children}
    </div>
  );
}

type Uploads = {
  label: string;
  items: readonly UploadItem[];
  preview?: boolean;
  disabled?: boolean;
  onRemove?: (file: File) => void;
  onCancel?: (file: File) => void;
  onRetry?: (file: File) => void;
  onReplace?: (file: File) => void;
};

function Entry({
  item,
  preview,
  disabled,
  onRemove,
  onRetry,
  onReplace,
  onCancel,
}: Pick<
  Uploads,
  "preview" | "disabled" | "onRemove" | "onCancel" | "onRetry" | "onReplace"
> & { item: UploadItem }) {
  const { file } = item;
  const replace = item.state === "failed" && item.replace;
  const recover = replace ? onReplace : onRetry;
  const action = replace ? "Replace" : "Try again";
  const row = useRef<HTMLLIElement>(null);
  function act(action: (file: File) => void) {
    // Try again and cancel replace the focused button. Keep the reader in this row.
    row.current?.focus();
    action(file);
  }
  return (
    <li ref={row} tabIndex={-1} aria-label={file.name}>
      <FileRow file={file} preview={preview}>
        {item.state === "pending"
          ? onCancel && (
              <Button
                disabled={disabled}
                aria-label={`Cancel ${file.name}`}
                onClick={() => act(onCancel)}
              >
                Cancel
              </Button>
            )
          : onRemove && (
              <Button
                disabled={disabled}
                aria-label={`Remove ${file.name}`}
                onClick={() => onRemove(file)}
              >
                Remove
              </Button>
            )}
      </FileRow>
      {item.state === "pending" && (
        <Progress
          label={item.label ?? `Uploading ${file.name}`}
          value={item.loaded}
          max={file.size || 1}
        />
      )}
      {item.state === "failed" && (
        <Failure
          error={item.error}
          action={
            recover && (
              <Button
                disabled={disabled}
                aria-label={`${action} ${file.name}`}
                onClick={() => act(recover)}
              >
                {action}
              </Button>
            )
          }
        />
      )}
      {item.state === "complete" && (
        <span role="status">{item.result ?? "Uploaded"}</span>
      )}
    </li>
  );
}

export function UploadList({ label, items, ...rest }: Uploads) {
  if (!items.length) return null;
  return (
    // biome-ignore lint/a11y/noRedundantRoles: Safari loses list semantics without visible native markers.
    <ul role="list" className="ui-upload-list" aria-label={label}>
      {items.map((item) => (
        <Entry key={fileKey(item.file)} item={item} {...rest} />
      ))}
    </ul>
  );
}
