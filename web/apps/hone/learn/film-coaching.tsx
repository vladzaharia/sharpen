import { Target } from "lucide-react";
import type { ReactNode } from "react";
import { Action, Actions, Foot, Poster } from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import type { Recap } from "../../../../src/team/coaching/view";
import { clubDay } from "../club-zone";
import { ChosenPlay, moments } from "../focus/moments";
import { broken } from "../replay/answer";
import { useWide } from "../replay/use-wide";
import { Bare, RecapHabit, type Selection, StartDrill } from "./coaching";
import { COACHING, Frame } from "./frame";
import { Recordings } from "./recordings";
import { suggested } from "./team-film";
import type { Props } from "./types";

/** Coaching from recordings: the suggested play in the paint, the rest under it. */
export function FilmCoaching({
  root,
  choices,
  props,
  session,
  recap,
  ...recordings
}: {
  root?: Parameters<typeof Frame>[0]["root"];
  choices?: ReactNode;
  props: Props;
  session?: Scrimmage;
  recap?: { recap: Recap; selection: Selection };
  reviews?: Recap[];
  history?: Scrimmage[];
  review?: ReactNode;
}) {
  const { data, staff, go, jump, busy, onBack } = props;
  const wide = useWide();
  const sessions = session
    ? [session]
    : [...(data.scrimmages?.sessions ?? [])].sort(
        (a, b) => b.startsAt - a.startsAt,
      );
  const lead = suggested(props, sessions, !!session);
  const card = lead?.item.card;
  const film = card ? moments(data, card) : [];
  const posted = card && film.length && jump ? card.lesson.cue : undefined;
  const below = (
    <div {...paintProps("black")} className="hl-ground">
      <div className="hone-practice hone-learn">
        <Recordings
          {...recordings}
          props={props}
          session={session}
          said={posted}
        />
      </div>
    </div>
  );
  const page = { root, choices, below };
  if (!card || !film.length || !jump)
    return recap ? (
      <RecapHabit {...page} {...recap} />
    ) : (
      <Bare
        {...page}
        props={props}
        says={session ? "No clips from this session yet" : "No clips yet"}
      />
    );
  const { ice, cue } = card.lesson;
  return (
    <Frame
      root={root}
      head={COACHING}
      name={card.title}
      fact={lead.session && clubDay(lead.session.startsAt)}
      busy={busy}
      onBack={onBack}
      below={below}
    >
      {choices}
      <ChosenPlay
        key={card.id}
        card={card}
        list={film}
        jump={(to) => jump(to, card.id)}
        busy={busy}
      />
      <div className="hl-ask">
        <Poster lines={broken(cue)} cap={wide ? 0.04 : 0.06} />
      </div>
      <Foot>
        <div className="hl-stand">
          <StartDrill i={ice.i} detail={ice.detail} props={props} />
          <Actions>
            <Action
              sign={<Target />}
              disabled={busy}
              onClick={() => go("focus", card.id)}
            >
              {staff ? "Game focus" : "My focus"}
            </Action>
          </Actions>
        </div>
      </Foot>
    </Frame>
  );
}
