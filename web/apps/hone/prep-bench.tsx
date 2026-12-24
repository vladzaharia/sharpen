import { Megaphone, Shield, X } from "lucide-react";
import { Fragment, useEffectEvent, useLayoutEffect, useRef } from "react";
import { Climb, Poster } from "../../../packages/ui/src";
import { sweaterKit } from "../../../packages/ui/src/ice";
import { paintProps } from "../../../packages/ui/src/paint";
import { Slab } from "../../../packages/ui/src/slab";
import { Cloth } from "../../../packages/ui/src/sweater";
import { benchCall } from "../../../src/team/coaching/reads";
import { type Metric, topics } from "../../../src/team/coaching/topics";
import { useTop } from "../../shell/stage";
import { IconButton } from "../../ui";
import { posterLines } from "./library-words";
import { play, SHEET } from "./prep-play";
import {
  calledOn,
  chosen,
  keeperOf,
  type Plate,
  picks,
  plates,
  type Read,
  role,
} from "./prep-words";
import type { Surface } from "./review/model";

/** One call at a time in letters that are read from the far end of the bench.
 * Nothing else is on the screen: the menu is away until it is closed. */
export function Bench({
  surface,
  items,
  selected,
  theirs,
  choose,
  leave,
}: {
  surface: Surface;
  items: Read[];
  selected?: Metric | null;
  theirs?: string;
  choose(key: Metric): void;
  leave(): void;
}) {
  useTop("danger");
  const dialog = useRef<HTMLDialogElement>(null);
  const page = useRef<HTMLElement>(null);
  const close = useEffectEvent(leave);
  const read = chosen(items, selected);
  const open = Boolean(read);
  useLayoutEffect(() => {
    const layer = dialog.current;
    if (!open || !layer) return;
    // Escape is the way back, not a closed layer over a page that is still open.
    const cancel = (event: Event) => {
      event.preventDefault();
      close();
    };
    layer.addEventListener("cancel", cancel);
    layer.showModal();
    page.current?.focus({ preventScroll: true });
    return () => {
      layer.removeEventListener("cancel", cancel);
      layer.close();
    };
  }, [open]);
  if (!read) return null;
  const { finding, subject } = read;
  const { key } = finding;
  const topic = topics[key];
  const keeper = keeperOf(read);
  // The first sentence is the call, the rest is read under it.
  const short = benchCall(key);
  const [first = short] = short.split(/(?<=\.) /);
  const call = first.replace(/\.$/, "");
  const more =
    short.slice(first.length).trim() ||
    (short === topic.action ? "" : topic.action);
  const words = picks(items);
  const lines = plates(surface.data, key);
  return (
    <dialog
      ref={dialog}
      {...paintProps("danger")}
      data-loud
      className="hone-prep__bench"
      aria-label="Bench cues"
    >
      <section
        ref={page}
        className="hone-prep__calls"
        aria-label="Bench cues"
        tabIndex={-1}
        data-lines={lines.length || undefined}
      >
        <div className="hone-prep__whom">
          <Climb>
            <span className="hone-prep__club">
              <Megaphone aria-hidden />
              <span>
                {role(key)}
                <small>
                  {subject.kind === "scout" ? "Their" : "Our"}{" "}
                  {topic.name.toLowerCase()}
                </small>
              </span>
            </span>
          </Climb>
          <IconButton label="Close" onClick={leave}>
            <X />
          </IconButton>
        </div>
        <div className="hone-prep__call" aria-live="polite">
          <Fragment key={key}>
            <Poster as="h2" lines={posterLines(call)} />
            {more && <p>{more}</p>}
            {keeper && (
              <button
                type="button"
                className="hone-prep__keeper"
                onClick={() =>
                  subject.kind === "scout" &&
                  surface.open({
                    name: "film",
                    subject: { ...subject, goalie: true },
                    key,
                  })
                }
              >
                <Shield aria-hidden />
                <span>
                  <strong>Goalie</strong> {keeper.action}
                </span>
              </button>
            )}
          </Fragment>
        </div>
        <Play key={`ice-${key}`} of={key} ours={surface.color} them={theirs} />
        {lines.length > 0 && <Plates lines={lines} />}
        {items.length > 1 && (
          <div className="hone-prep__jobs">
            <Slab
              big
              label="Cues"
              value={String(items.indexOf(read))}
              options={items.map((item, i) => ({
                value: String(i),
                label: words[i] ?? "",
                say: `${i + 1}, ${words[i]}. ${benchCall(item.finding.key)}`,
              }))}
              onChange={(to) => {
                const next = items[Number(to)];
                if (next) choose(next.finding.key);
              }}
            />
          </div>
        )}
      </section>
    </dialog>
  );
}

/** The moment of the call on the page's own ice: both clubs in their sweaters,
 * the way of the one it is for, and the puck. */
function Play({
  of,
  ours,
  them,
}: {
  of: Metric;
  ours?: string;
  them?: string;
}) {
  const scene = play(of);
  if (!scene) return null;
  const { view, size, skaters, way, tip, puck, pass } = scene;
  const kits = {
    ours: sweaterKit(ours ? { primary: ours, secondary: "#ffffff" } : {}),
    // The visitors' white, unless we wear it ourselves.
    theirs: sweaterKit(
      /^#f[a-f\d]f[a-f\d]f/i.test(ours ?? "")
        ? { primary: them ?? "#000000", secondary: "#ffffff" }
        : { primary: "#ffffff", secondary: them ?? "#000000" },
    ),
  };
  return (
    <svg
      className="hone-prep__play"
      viewBox={view.join(" ")}
      preserveAspectRatio="xMidYMax"
      style={{ strokeWidth: size * 0.055 }}
      aria-hidden="true"
    >
      <g className="hone-prep__lines">
        <path data-out="" fillRule="evenodd" d={SHEET.out} />
        <path data-crease="" d={SHEET.crease} />
        <path d={SHEET.lines} />
        <path data-dots="" d={SHEET.dots} strokeWidth={size * 0.2} />
      </g>
      <path className="hone-prep__boards" d={SHEET.boards} />
      <path className="hone-prep__net" d={SHEET.nets} />
      {skaters.map(({ id, trail }) =>
        trail ? (
          <path
            key={id}
            className="hone-prep__trail"
            d={trail}
            strokeWidth={size * 0.09}
            strokeDasharray={`0 ${size * 0.19}`}
          />
        ) : null,
      )}
      {pass && (
        <path
          className="hone-prep__pass"
          d={pass}
          strokeWidth={size * 0.08}
          strokeDasharray={`${size * 0.2} ${size * 0.16}`}
        />
      )}
      {way && (
        <g className="hone-prep__run">
          <path d={way} strokeWidth={size * 0.13} />
          {tip && <path data-tip="" d={tip} />}
        </g>
      )}
      {skaters.map(({ id, at: [x, y], lead, rival }) => {
        const wide = size * (lead ? 1.3 : 1);
        return (
          <g
            key={id}
            transform={`translate(${x - wide / 2} ${y - wide / 2}) scale(${wide / 200})`}
          >
            <Cloth kit={rival ? kits.theirs : kits.ours} />
          </g>
        );
      })}
      {puck && (
        <circle
          className="hone-prep__puck"
          cx={puck[0]}
          cy={puck[1]}
          r={size * 0.13}
          strokeWidth={size * 0.05}
        />
      )}
    </svg>
  );
}

/** Who goes out, by number. The ones the call is for are lit. */
function Plates({ lines }: { lines: Plate[] }) {
  return (
    <ul className="hone-prep__plates">
      {lines.map(({ name, rows }) => (
        <li key={name}>
          <span>{name}</span>
          {rows.map((row) => (
            <span key={row[0]?.slot} className="hone-prep__numbers">
              {row.map(({ slot, number, who, on }) => (
                <b key={slot} data-on={on || undefined} title={who}>
                  <span aria-hidden="true">{number}</span>
                  <span className="sr-only">
                    {on ? `${who}, ${calledOn}` : who}
                  </span>
                </b>
              ))}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}
