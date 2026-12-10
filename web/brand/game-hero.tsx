import { type LucideIcon, MapPin } from "lucide-react";
import type { ReactNode } from "react";
import { Crest, type CrestTeam } from "./crest";
import "./css/core.css";

/** TV listing: two crests with names, a top line, the time or score as children, an optional line under it and the rink. */
export function GameHero({
  left,
  right,
  top,
  children,
  under,
  rink,
}: {
  left: CrestTeam;
  right: CrestTeam;
  top: { icon?: LucideIcon; text: string };
  children: ReactNode;
  under?: ReactNode;
  rink?: string;
}) {
  const TopIcon = top.icon;
  return (
    <section className="game-hero" aria-label={`${left.name} vs ${right.name}`}>
      {[left, right].map((team, i) => (
        <div
          className={`game-hero__team${i === 0 ? "" : " game-hero__team--right"}`}
          key={i === 0 ? "left" : "right"}
        >
          <Crest team={team} size={56} decorative />
          <span className="game-hero__name" title={team.name}>
            {team.name}
          </span>
        </div>
      ))}
      <div className="game-hero__when">
        <span className="game-hero__top">
          {TopIcon ? <TopIcon aria-hidden /> : null}
          {top.text}
        </span>
        {children}
        {under ? <span>{under}</span> : null}
        {rink ? (
          <span className="game-hero__top">
            <MapPin aria-hidden />
            {rink}
          </span>
        ) : null}
      </div>
    </section>
  );
}
