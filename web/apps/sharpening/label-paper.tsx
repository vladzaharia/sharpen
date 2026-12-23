import { useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import {
  type LabelHeight,
  type LabelVariant,
  labelSize,
  labelSvg,
} from "../../../src/labels";
import {
  endpoint,
  get,
  type LabelDetails,
  type LabelInventory,
  request,
} from "../../client";

export type Sticker = {
  key: string;
  code: string;
  source: string;
  width: number;
  height: number;
};

/** The sticker of one label as a batch prints it. */
export function batchSticker({
  code,
  label,
}: {
  code: string;
  label: string;
}): Sticker {
  const [width, height] = labelSize("compact");
  return { key: code, code, width, height, source: drawnSticker(code, label) };
}

/** The plain sticker, drawn here: a batch prints it, and a draft shows it before it is saved. */
export const drawnSticker = (
  code: string,
  label: string,
  size: LabelHeight = 1.25,
) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(labelSvg(null, code, "compact", undefined, undefined, size, label, "light"))}`;

export async function batchStickers(
  guild: string,
  batch: string,
  signal: AbortSignal,
): Promise<Sticker[]> {
  // A batch has at most 200 codes. Its endpoint ignores pagination. Never send
  // the visible page's offset, text or state when printing the complete set.
  const inventory = await get<LabelInventory>("/api/labels", {
    guild,
    values: { batch },
    signal,
  });
  const labels = inventory.labels.filter(
    (label) => label.batch_id === batch && !label.revoked_at,
  );
  if (!labels.length) throw new Error("No active labels in this batch.");
  return labels.map(batchSticker);
}

export async function stickerImage(
  { guildId, label, revision }: LabelDetails,
  variant: LabelVariant,
  size: LabelHeight,
  signal: AbortSignal,
  theme?: "light",
) {
  const response = await request(
    endpoint("/api/profile-label", guildId, {
      code: label.code,
      variant,
      size,
      theme,
    }),
    { signal, headers: { "If-Match": `"${revision}"` } },
  );
  if (!response.headers.get("content-type")?.startsWith("image/svg+xml"))
    throw new Error("Could not load this label.");
  return response.blob();
}

export function usePrint(active = true) {
  const host = useRef<HTMLDivElement>(null);
  const job = useRef<AbortController | null>(null);
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState<Error>();
  useLayoutEffect(() => {
    const clear = () => setStickers([]);
    if (!active) {
      clear();
      setPrinting(false);
      setError(undefined);
      return;
    }
    window.addEventListener("afterprint", clear);
    return () => {
      job.current?.abort();
      job.current = null;
      window.removeEventListener("afterprint", clear);
    };
  }, [active]);
  async function print(build: (signal: AbortSignal) => Promise<Sticker[]>) {
    const sheet = host.current;
    if (!sheet || job.current) return;
    const controller = new AbortController();
    job.current = controller;
    setPrinting(true);
    setError(undefined);
    setStickers([]);
    try {
      const next = await build(controller.signal);
      if (controller.signal.aborted || sheet !== host.current) return;
      flushSync(() => setStickers(next));
      await Promise.all(
        Array.from(sheet.querySelectorAll("img"), (img) => img.decode()),
      );
      if (!controller.signal.aborted && sheet === host.current) window.print();
    } catch (failure) {
      if (controller.signal.aborted) return;
      setStickers([]);
      setError(
        failure instanceof Error
          ? failure
          : new Error("Unable to print labels."),
      );
    } finally {
      if (job.current === controller) {
        job.current = null;
        setPrinting(false);
      }
    }
  }
  return {
    print,
    printing,
    error,
    sheet:
      active &&
      createPortal(
        <div className="print-sheet" ref={host}>
          {stickers.map(({ key, code, source, width, height }) => (
            <img
              key={key}
              alt={`Skate label ${code}`}
              src={source}
              style={{ width: `${width}mm`, height: `${height}mm` }}
            />
          ))}
        </div>,
        document.body,
      ),
  };
}
