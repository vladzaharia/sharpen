import { Sweater, type SweaterColors } from "../../../../packages/ui/src";
import { sweaterName } from "../../../../packages/ui/src/sweater-name";
import { rinkInks } from "../../../shell/inks";
import type { Night } from "../jobs";
import { clothOf } from "../shared";
import { useHome } from "./context";
import { numberOf } from "./parts";

const MESH =
  "M136 236l14 48h100l14-48M150 236l8 48M168 236l5 48M186 236l2 48M200 236v48M214 236l-2 48M232 236l-5 48M250 236l-8 48M139 248h122M143 260h114M147 272h106";

type Goalie = { name?: string; number?: string | null };

/** The net tonight, from the slot. Whoever starts stands in it, and I beside it when I back up. */
function Crease({
  me,
  starter,
  colors,
}: {
  me: Goalie;
  /** Somebody else's net, and I am the backup. */
  starter?: Goalie;
  colors?: SweaterColors;
}) {
  const title = starter
    ? `${starter.name?.split(" ")[0] ?? "Starter"}’s net`
    : "Your net";
  const sweater = ({ number }: Goalie) => (
    <Sweater side="back" number={number} colors={colors} />
  );
  return (
    <div
      className="stride-next__crease"
      style={rinkInks}
      role="img"
      aria-label={starter ? `${title}, you back up` : title}
    >
      <svg
        viewBox="0 0 400 300"
        preserveAspectRatio="xMidYMax slice"
        aria-hidden="true"
        focusable="false"
      >
        <path data-part="crease" d="M112 236V196a88 88 0 0 1 176 0v40z" />
        <path data-part="goal" d="M-600 236h1600" />
        <path data-part="mesh" d={MESH} />
        <path data-part="frame" d="M134 236l14 50h104l14-50" />
        <circle data-part="circle" cx="414" cy="120" r="86" />
      </svg>
      <b aria-hidden="true">{title}</b>
      <span aria-hidden="true">
        {sweater(starter ?? me)}
        <i data-me={!starter || undefined}>
          {starter ? sweaterName(starter.name ?? "") : "You"}
        </i>
      </span>
      {starter && (
        <span data-beside aria-hidden="true">
          {sweater(me)}
          <i data-me>You</i>
        </span>
      )}
    </div>
  );
}

/** Only a published lineup puts somebody in the net. */
export function MyCrease({ job: { game, hero } }: { job: Night }) {
  const { me } = useHome();
  const starter = hero?.lineup?.label === "G1" ? null : hero?.lineup?.goalie;
  return (
    <Crease
      me={{ name: me?.name, number: numberOf(game, me) }}
      starter={
        starter ? { name: starter.name, number: starter.numeral } : undefined
      }
      colors={clothOf(game.teamColor)}
    />
  );
}
