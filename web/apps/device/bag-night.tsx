import { Link } from "@tanstack/react-router";
import { CalendarDays } from "lucide-react";
import type { ReactNode } from "react";
import { Foot, Poster } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import type { KitKind } from "../../../src/core/kit-tags";
import { playerPaths } from "../../routes";
import { useWorkspace } from "../../workspace";
import { clubSearch } from "../player/shared";

/** No game to pack for: the bag lies shut, or the door to the ice stands open. */
export function BagNight({
  kind,
  lede,
  lines,
  cap,
}: {
  kind: KitKind;
  lede: string;
  lines: [string, ...string[]];
  cap: number;
}) {
  const { guild } = useWorkspace();
  return (
    <>
      <div className="device-night">
        <Poster lede={lede} lines={lines} cap={cap} />
        <div className="device-night__field" data-kind={kind} aria-hidden>
          {kind === "bag" ? <ShutBag /> : <IceDoor />}
        </div>
      </div>
      <Foot>
        <Link
          className={buttonClass({
            variant: "primary",
            size: "big",
            wide: true,
          })}
          to={playerPaths.schedule}
          search={clubSearch(guild)}
        >
          <CalendarDays aria-hidden />
          Calendar
        </Link>
      </Foot>
    </>
  );
}

const Picture = ({
  whole,
  children,
}: {
  whole?: boolean;
  children: ReactNode;
}) => (
  <svg
    viewBox="0 0 400 260"
    preserveAspectRatio={`xMidYMid ${whole ? "meet" : "slice"}`}
    aria-hidden="true"
    focusable="false"
  >
    {children}
  </svg>
);

/** The bag on the floor, a stick under its straps. */
const ShutBag = () => (
  <Picture whole>
    <path className="dn-dim" d="M20 238 372 206 394 219 48 252Z" />
    <path
      className="dn-black"
      d="M46 128 62 106 330 82 358 94 380 196 366 216 62 244 38 226Z"
    />
    <path
      className="dn-side"
      d="M330 82 358 94 380 196 366 216 336 218 322 118Z"
    />
    <path className="dn-side" d="M92 158 206 148 212 206 96 216Z" />
    <path className="dn-seam" d="M92 172 207 162" />
    <path className="dn-teeth" d="M64 118 324 95" />
    <path className="dn-pull" d="M300 91 326 89 326 101 300 103Z" />
    <path
      className="dn-strap"
      d="M118 236 110 122Q112 44 190 40 262 38 268 108L280 222"
    />
    <path className="dn-grip" d="M160 47Q190 36 222 43" />
    <path className="dn-shaft" d="M396 8 104 196" />
    <path
      className="dn-white"
      d="M112 184 100 206 40 232 22 230 18 220 34 214 92 194Z"
    />
    <path
      className="dn-black"
      d="M52 212 66 206 73 219 58 226ZM76 202 84 199 94 209 82 215Z"
    />
  </Picture>
);

/** The boards seen from the bench: the door stands open and the ice is behind it. */
const IceDoor = () => (
  <Picture>
    <path className="dn-glass" d="M0 0H400V112H0Z" />
    <path className="dn-far" d="M0 74H400V104H0Z" />
    <path className="dn-farkick" d="M0 102H400V107H0Z" />
    <path className="dn-white" d="M0 107H400V212H0Z" />
    <path className="dn-red" d="M0 152H400V158H0Z" />
    <ellipse className="dn-blueline" cx="196" cy="156" rx="112" ry="30" />
    <path className="dn-post" d="M36 0V112M136 0V112M250 0V112M362 0V112" />
    <path className="dn-white" d="M-4 112H138V214H-4ZM250 112H404V214H250Z" />
    <path className="dn-rail" d="M-4 106H140V118H-4ZM248 106H404V118H248Z" />
    <path className="dn-kick" d="M-4 196H138V214H-4ZM250 196H404V214H250Z" />
    <path className="dn-seam" d="M36 118V196M362 118V196" />
    <path className="dn-floor" d="M-4 214H404V264H-4Z" />
    <path className="dn-sill" d="M134 208H254V218H134Z" />
    <path className="dn-dim" d="M254 218 338 252 368 252 372 214Z" />
    <path className="dn-door" d="M250 112 336 126V248L250 214Z" />
    <path className="dn-kick" d="M250 194 336 226V248L250 214Z" />
    <path className="dn-rail" d="M248 105 338 119V133L248 118Z" />
    <path className="dn-black" d="M306 142 328 146V160L306 155Z" />
    <path className="dn-white" d="M310 147 324 149V153L310 150Z" />
  </Picture>
);
