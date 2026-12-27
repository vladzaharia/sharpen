import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import {
  type CSSProperties,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { toast } from "../../../packages/ui/src";
import type { Agenda, Plan } from "../../../src/mobile/model";
import { useWorkspace } from "../../workspace";
import { meQuery } from "../player/api";
import {
  type BagItem,
  bagItems,
  inBoth,
  inNet,
  otherBag,
  type Packed,
  packedKey,
  readPacked,
} from "./bag-items";
import { feel } from "./feel";

/** One thing after the other when the rest goes in at once. */
const STEP = 90;
const FLIGHT = 440;

/** The ticks of one bag. They live on this phone and need no signal. */
export function useBag(plan: Plan, agenda: Agenda) {
  // The bag lies beside the page, where the page’s own person does not reach.
  const { guild } = useWorkspace();
  const me = useQuery({ ...meQuery(guild), enabled: false }).data;
  const key = packedKey(agenda.scope);
  const [packed, update] = useState(() => readPacked(key, agenda.at));
  const other = otherBag(plan);
  // A goalie by the profile gets the goalie bag first, as one in net does.
  const net = inNet(plan, agenda) || me?.kind === "goalie";
  const goalie = net !== !!packed[other];
  const items = bagItems(plan, agenda, goalie);
  const change = (
    ids: string[],
    on: boolean,
    current: Packed = readPacked(key, agenda.at),
  ) => {
    for (const id of ids)
      if (on) current[id] = plan.end;
      else delete current[id];
    try {
      localStorage.setItem(key, JSON.stringify(current));
    } catch {
      feel("failure");
      toast("Couldn’t save your checklist.", "error");
      return false;
    }
    update(current);
    return true;
  };
  return {
    items,
    goalie,
    /** The skates and sticks that are in stay in. */
    swap: () => {
      const current = readPacked(key, agenda.at);
      for (const { from, to } of inBoth(plan, agenda, goalie))
        if (current[from]) current[to] = plan.end;
        else delete current[to];
      return change([other], !packed[other], current);
    },
    change,
    has: (id: string) => !!packed[id],
    left: items.filter(({ id }) => !packed[id]),
  };
}
type Bag = ReturnType<typeof useBag>;

/** The thing itself flies into the bag: a copy, so nothing on the page moves. */
function toss(slat: Element | null, pull: Element | null, delay: number) {
  const sign = slat?.querySelector("svg");
  if (!sign || !pull || matchMedia("(prefers-reduced-motion: reduce)").matches)
    return;
  const from = sign.getBoundingClientRect();
  const to = pull.getBoundingClientRect();
  // Out of sight there is nothing to fly to.
  if (to.top > innerHeight || to.bottom < 0) return;
  const copy = sign.cloneNode(true) as SVGElement;
  copy.setAttribute("class", "device-bag__toss");
  copy.style.cssText = `inset:${from.top}px auto auto ${from.left}px;width:${from.width}px;height:${from.height}px;color:${getComputedStyle(pull).getPropertyValue("--ink")}`;
  document.body.appendChild(copy);
  const x = to.left + to.width / 2 - from.left - from.width / 2;
  const y = to.top + to.height / 2 - from.top - from.height / 2;
  const run = copy.animate(
    [
      { translate: "0 0", scale: 1, opacity: 1 },
      {
        translate: `${x * 0.4}px ${Math.min(0, y * 0.4 - 70)}px`,
        scale: 1.25,
        opacity: 1,
        offset: 0.4,
      },
      { translate: `${x}px ${y}px`, scale: 0.4, opacity: 0.9 },
    ],
    { duration: FLIGHT, delay, easing: "ease-out", fill: "both" },
  );
  run.onfinish = run.oncancel = () => copy.remove();
}

/** The slats of the bag and the zip that closes with each tick. */
export function Slats({
  bag,
  pull,
  pack,
  moment,
}: {
  bag: Bag;
  pull: RefObject<HTMLElement | null>;
  pack: (items: BagItem[], on: boolean) => void;
  moment?: Moment;
}) {
  const { items, has, left } = bag;
  return (
    <>
      <fieldset
        className="device-bag__slats"
        data-many={items.length > 9 ? "" : undefined}
      >
        <legend className="sr-only">In the bag</legend>
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            data-slat={item.id}
            aria-pressed={has(item.id)}
            style={
              {
                "--wait": `${Math.max(0, moment?.ids.indexOf(item.id) ?? 0) * STEP}ms`,
              } as CSSProperties
            }
            onClick={() => pack([item], !has(item.id))}
          >
            {item.sign}
            <span>{item.words}</span>
            <Check className="device-bag__tick" aria-hidden />
          </button>
        ))}
      </fieldset>
      <div
        className="device-bag__zip"
        data-shut={left.length ? undefined : ""}
        data-just={moment && !left.length ? "" : undefined}
        style={
          {
            "--at": items.length ? 1 - left.length / items.length : 0,
            "--run": `${Math.max(380, (moment?.ids.length ?? 0) * STEP)}ms`,
            "--land": moment?.on ? `${FLIGHT - 120}ms` : "0ms",
          } as CSSProperties
        }
        aria-hidden="true"
      >
        <i />
        <i />
        <span>
          <b ref={pull} />
          <b />
        </span>
      </div>
    </>
  );
}
type Moment = { ids: string[]; on: boolean };

/** Ticking: the thing flies, the zip runs, and the last one closes the bag. */
export function usePack(bag: Bag) {
  const pull = useRef<HTMLElement>(null);
  const [moment, setMoment] = useState<Moment>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const pack = (items: BagItem[], on: boolean) => {
    const ids = items.map(({ id }) => id);
    if (!bag.change(ids, on)) return;
    setMoment({ ids, on });
    clearTimeout(timer.current);
    feel("tick");
    if (!on) return;
    ids.forEach((id, index) => {
      toss(
        document.querySelector(`[data-slat="${id}"]`),
        pull.current,
        index * STEP,
      );
    });
    if (bag.left.every(({ id }) => ids.includes(id)))
      timer.current = setTimeout(
        () => feel("success"),
        FLIGHT + ids.length * STEP,
      );
  };
  return { pull, pack, moment };
}
