import { Download, Link, MessageCircle, Share2 } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Action,
  Actions,
  Button,
  Segmented,
  Switch,
  toast,
} from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import { prefersReducedMotion } from "../../../packages/ui/src/motion";
import { OPEN_IN_DISCORD } from "../../../src/copy";
import { nativeClient } from "../../../src/core/native-client";
import { embedded, openOutside } from "../../client";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { Card, picturesOf } from "./game/card";
import type { Shape } from "./game/card-frame";
import type { CardKind, Facts } from "./game/cards";
import { pictureOf } from "./game/picture";
import styles from "./game/share.css?url";
import { usePictures } from "./game/use-pictures";
import { useNeedsSignal } from "./next/signal";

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

/** Pictures made here from facts: choose one, then share or save it. */
export function SharePane({
  facts,
  list,
  words,
  url,
  posted,
  onClose,
}: {
  facts: Facts;
  list: { kind: CardKind; name: string }[];
  /** What goes along with the picture. */
  words: string;
  url: string;
  /** The message in Discord that already shows this. */
  posted?: string;
  onClose: () => void;
}) {
  const offline = useNeedsSignal(OPEN_IN_DISCORD);
  const pictures = usePictures(picturesOf(facts));
  const [chosen, setChosen] = useState<CardKind>(list[0]?.kind ?? "season");
  const [shape, setShape] = useState<Shape>("story");
  const [names, setNames] = useState(true);
  const [busy, setBusy] = useState(false);
  const cards = useRef(new Map<CardKind, SVGSVGElement>());
  const made = useRef<{ key: string; file: Promise<File> }>(undefined);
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

  const act = async (failed: string, then: () => Promise<void>) => {
    setBusy(true);
    try {
      await then();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        toast(failed, "error");
    } finally {
      setBusy(false);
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
  // A browser gets a new tab; the apps hand the address to Discord when it is installed.
  const open = async (message: string) => {
    if (embedded) await openOutside(message);
    else if (native) location.assign(message);
    else window.open(message, "_blank", "noopener");
  };
  // In the app a file is kept through the phone's own sheet.
  const saves =
    !native || canShare([new File([""], "a.png", { type: "image/png" })]);
  const waits = !pictures || busy;
  return (
    <Task
      title="Share"
      paint="accent"
      className="stride-share"
      onClose={onClose}
      footer={
        <div className="stride-share__foot">
          <Button
            variant="primary"
            size="big"
            wide
            disabled={waits}
            onClick={() => void act("Couldn’t share it. Try again.", share)}
          >
            <Share2 aria-hidden /> Share
          </Button>
          <Actions>
            {saves && (
              <Action
                sign={<Download aria-hidden />}
                disabled={waits}
                onClick={() =>
                  void act("Couldn’t save it. Try again.", async () => {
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
              onClick={() => void act("Couldn’t copy it. Try again.", copy)}
            >
              Copy link
            </Action>
            {posted && !offline && (
              <Action
                sign={<MessageCircle aria-hidden />}
                onClick={() =>
                  void act("Couldn’t open it. Try again.", () => open(posted))
                }
              >
                {OPEN_IN_DISCORD}
              </Action>
            )}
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
  children: (kind: CardKind) => ReactNode;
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
