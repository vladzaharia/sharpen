import { Download, Link, Share2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Action,
  Actions,
  Button,
  Segmented,
  Switch,
  toast,
} from "../../../../packages/ui/src";
import { feel } from "../../../../packages/ui/src/feel";
import { prefersReducedMotion } from "../../../../packages/ui/src/motion";
import { nativeClient } from "../../../../src/core/native-client";
import { Task } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import { finalLine } from "../next/words";
import { Card, picturesOf } from "./card";
import type { Shape } from "./card-frame";
import { type CardKind, type Facts, sharedOf } from "./cards";
import { useFacts, usePictures } from "./facts";
import { pictureOf } from "./picture";
import styles from "./share.css?url";
import { useView } from "./view";

const SHAPES = [
  { value: "story", label: "Story" },
  { value: "square", label: "Square" },
];

const canShare = (files: File[]) => {
  try {
    return !!navigator.canShare?.({ files });
  } catch {
    return false;
  }
};

/** Pictures of the final, made here: choose one, then share or save it. */
export function ShareSheet({ onClose }: { onClose: () => void }) {
  const facts = useFacts();
  return facts && <Sharing facts={facts} onClose={onClose} />;
}

function Sharing({ facts, onClose }: { facts: Facts; onClose: () => void }) {
  const { data } = useView();
  const pictures = usePictures(picturesOf(facts));
  const list = sharedOf(facts);
  const [chosen, setChosen] = useState<CardKind>("score");
  const [shape, setShape] = useState<Shape>("story");
  const [names, setNames] = useState(true);
  const [busy, setBusy] = useState<"share" | "save">();
  const cards = useRef(new Map<CardKind, SVGSVGElement>());
  const made = useRef<{ key: string; file: Promise<File> }>(undefined);
  const words = finalLine(data.game);
  const url = `${location.origin}${location.pathname}`;
  const native = !!nativeClient(navigator.userAgent);
  const file = () => {
    const key = [chosen, shape, names, pictures?.size].join();
    if (made.current?.key === key) return made.current.file;
    const svg = cards.current.get(chosen);
    const making = svg
      ? pictureOf(svg).then(
          (blob) =>
            new File([blob], `${chosen}-${shape}.png`, { type: "image/png" }),
        )
      : Promise.reject(new Error("No drawing"));
    made.current = { key, file: making };
    // One that failed is made again when it is asked for.
    making.catch(() => {
      if (made.current?.file === making) made.current = undefined;
    });
    return making;
  };
  const latest = useRef(file);
  latest.current = file;
  // A share sheet opens only right after a press, so the picture waits for it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new choice makes a new picture.
  useEffect(() => {
    if (!pictures) return;
    const soon = setTimeout(() => void latest.current().catch(() => {}), 250);
    return () => clearTimeout(soon);
  }, [pictures, chosen, shape, names]);

  const act = async (what: "share" | "save", then: () => Promise<void>) => {
    setBusy(what);
    try {
      await then();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        toast(
          what === "save"
            ? "Couldn’t save it. Try again."
            : "Couldn’t share it. Try again.",
          "error",
        );
    } finally {
      setBusy(undefined);
    }
  };
  const copy = async () => {
    await navigator.clipboard.writeText(url);
    toast("Copied.", "success");
  };
  const save = (picture: File) => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(picture);
    link.download = picture.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    toast("Saved.", "success");
  };
  const share = async () => {
    const picture = await file();
    if (canShare([picture])) {
      await navigator.share({ files: [picture], text: `${words} ${url}` });
      feel("success");
    } else if (!native) save(picture);
    else if (navigator.share) await navigator.share({ text: words, url });
    else await copy();
  };
  // In the app a file is kept through the phone's own sheet.
  const saves =
    !native || canShare([new File([""], "a.png", { type: "image/png" })]);
  return (
    <Task
      title="Share"
      paint="snow"
      className="stride-share"
      onClose={onClose}
      footer={
        <div className="stride-share__foot">
          <Button
            variant="primary"
            size="big"
            wide
            disabled={!pictures || !!busy}
            onClick={() => void act("share", share)}
          >
            <Share2 aria-hidden /> Share
          </Button>
          <Actions>
            {saves && (
              <Action
                sign={<Download aria-hidden />}
                disabled={!pictures || !!busy}
                onClick={() =>
                  void act("save", async () => {
                    const picture = await file();
                    if (native) await navigator.share({ files: [picture] });
                    else save(picture);
                  })
                }
              >
                Save picture
              </Action>
            )}
            <Action
              sign={<Link aria-hidden />}
              onClick={() => void act("share", copy)}
            >
              Copy link
            </Action>
          </Actions>
        </div>
      }
    >
      <Styles href={styles} />
      <Picker
        shape={shape}
        chosen={chosen}
        list={list}
        onChoose={(kind) => {
          if (kind === chosen) return;
          feel("tick");
          setChosen(kind);
        }}
      >
        {(kind) =>
          pictures && (
            <Card
              ref={(svg) => {
                if (svg) cards.current.set(kind, svg);
                else cards.current.delete(kind);
              }}
              kind={kind}
              facts={facts}
              pictures={pictures}
              shape={shape}
              names={names}
            />
          )
        }
      </Picker>
      <Segmented
        label="Shape"
        hideLabel
        options={SHAPES}
        value={shape}
        onValueChange={(value) => setShape(value as Shape)}
      />
      {!!facts.scorers.length && (
        <Switch
          label="Teammates' names"
          checked={names}
          onCheckedChange={setNames}
        />
      )}
    </Task>
  );
}

/** The pictures side by side. The one in the middle is the one that is shared. */
function Picker({
  shape,
  chosen,
  list,
  onChoose,
  children,
}: {
  shape: Shape;
  chosen: CardKind;
  list: { kind: CardKind; name: string }[];
  onChoose: (kind: CardKind) => void;
  children: (kind: CardKind) => React.ReactNode;
}) {
  const row = useRef<HTMLFieldSetElement>(null);
  const opened = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another shape moves the middle.
  useLayoutEffect(() => {
    const scroller = row.current;
    const card = scroller?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!scroller || !card) return;
    scroller.scrollTo({
      left: card.offsetLeft + card.offsetWidth / 2 - scroller.clientWidth / 2,
      behavior:
        opened.current && !prefersReducedMotion() ? "smooth" : "instant",
    });
    opened.current = true;
  }, [chosen, shape]);
  const latest = useRef(onChoose);
  latest.current = onChoose;
  useEffect(() => {
    const scroller = row.current;
    if (!scroller) return;
    let rest: ReturnType<typeof setTimeout>;
    const stood = () => {
      clearTimeout(rest);
      rest = setTimeout(() => {
        const middle = scroller.scrollLeft + scroller.clientWidth / 2;
        const from = (card: HTMLElement) =>
          Math.abs(card.offsetLeft + card.offsetWidth / 2 - middle);
        const [near] = [
          ...scroller.querySelectorAll<HTMLElement>("button"),
        ].sort((a, b) => from(a) - from(b));
        if (near?.dataset.kind) latest.current(near.dataset.kind as CardKind);
      }, 140);
    };
    scroller.addEventListener("scroll", stood, { passive: true });
    return () => {
      clearTimeout(rest);
      scroller.removeEventListener("scroll", stood);
    };
  }, []);
  return (
    <fieldset
      ref={row}
      aria-label="Picture"
      className="stride-share__pick"
      data-shape={shape}
    >
      {list.map(({ kind, name }) => (
        <button
          key={kind}
          type="button"
          data-kind={kind}
          aria-pressed={kind === chosen}
          onClick={() => onChoose(kind)}
        >
          <span data-paint="steel">{children(kind)}</span>
          <b>{name}</b>
        </button>
      ))}
    </fieldset>
  );
}
