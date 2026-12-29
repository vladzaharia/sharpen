import { type ClipTimes, share } from "../../../../src/team/coaching/control";
import { sampleTime } from "../../../../src/team/coaching/time";
import { GameFigures } from "../../../brand/game-figures";
import { controlOf } from "../one/control";

export function Control({
  times,
  game,
  player,
}: {
  times?: ClipTimes[];
  game?: string;
  player?: string;
}) {
  const stats = times?.find((t) => t.id === game);
  if (!stats) return null;
  const personal = stats.players.find((p) => p.id === player);
  if (player && !personal) return null;
  const c = personal?.clock ?? stats.clock;
  const side = stats.side ?? "home";
  const ratio = stats.practice ? undefined : share(c, side);
  const figures = controlOf(times, game, player);
  if (!figures.length) return null;
  const rest = [
    c.loose && `${sampleTime(c.loose)} loose`,
    c.contested && `${sampleTime(c.contested)} contested`,
    c.unknown && `${sampleTime(c.unknown)} unseen`,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <section className="hr-tight">
      <h3>
        {personal ? "In reviewed clips" : "Puck control in reviewed clips"}
      </h3>
      {!stats.side && (
        <p className="hr-meta">
          Home {stats.home}, away {stats.away}
        </p>
      )}
      <GameFigures items={figures} />
      {!stats.practice && rest && <p className="hr-meta">{rest}</p>}
      {ratio && (
        <p className="hr-meta">
          {sampleTime(c[side])} of {sampleTime(ratio.controlled)} controlled
          {personal ? " while visible" : ""}
          {c.unknown > 0 &&
            `, ${Math.floor(ratio.min)}–${Math.ceil(ratio.max)}% including unseen time`}
        </p>
      )}
    </section>
  );
}
