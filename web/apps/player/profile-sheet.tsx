import { useQuery } from "@tanstack/react-query";
import { useCallback, useContext, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Crest, Poster, Sweater } from "../../../packages/ui/src";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { MY_PROFILE } from "../../../src/copy";
import { clubCrest } from "../../brand";
import { lookOf } from "../../parts/season/look";
import { positionWords } from "../../parts/season/person";
import { PaneContext } from "../../shell/frame";
import { Touches } from "../../shell/side";
import { useWorkspace } from "../../workspace";
import { meQuery, type PlayerMe, type Read } from "./api";
import { usePlayerIdentity } from "./identity";
import { type Draft, Groups, Register } from "./me-groups";
import { Unread } from "./me-unread";
import { roleName } from "./shared";
import { profileTeams } from "./teams";

/** What a person sets about themselves, as a page: in Stride, and in Home's frame. */
export function MyProfile({
  saved,
  season,
  onPaint,
  onUnread,
}: {
  /** A save went through. */
  saved?(): void;
  /** It stands in Stride, where My season is. */
  season?: boolean;
  /** The colour it stands on, for what the frame draws around it. */
  onPaint?(paint: Paint | undefined): void;
  onUnread?(unread: boolean): void;
}) {
  const { guild } = useWorkspace();
  const me = useQuery(meQuery(guild));
  const pane = useContext(PaneContext)?.pane;
  const { preferredTeamId } = usePlayerIdentity();
  const [draft, setDraft] = useState<Draft>();
  // Registering here: the page goes on with the groups.
  const [joined, setJoined] = useState<string>();
  const person = me.data;
  const teams = person ? profileTeams(person) : [];
  const team = teams.find(({ id }) => id === preferredTeamId) ?? teams[0];
  const look = lookOf(team, true);
  const hero = person ? look.hero : undefined;
  const key = JSON.stringify(hero);
  useLayoutEffect(() => {
    if (key !== undefined) onPaint?.(JSON.parse(key) as Paint);
  }, [key, onPaint]);
  const failed = !person && (me.isError || me.isPaused);
  const [box, slot] = useBox();
  const beside =
    person &&
    box &&
    createPortal(
      person.registered ? (
        <Groups
          key={guild}
          me={person}
          season={season}
          arrived={joined === guild}
          onDraft={setDraft}
          saved={saved}
        />
      ) : (
        <Register
          key={guild}
          me={person}
          onDraft={setDraft}
          done={() => {
            setJoined(guild);
            saved?.();
          }}
        />
      ),
      box,
    );
  return (
    <>
      {person ? (
        <div
          className="stride-season__hero stride-me__hero"
          {...paintProps(look.hero)}
          data-dress={person.registered ? undefined : ""}
        >
          <Card
            person={person}
            teams={teams}
            team={team}
            look={look}
            draft={draft}
          />
        </div>
      ) : (
        <Unread read={me} onPaint={onPaint} onUnread={onUnread} />
      )}
      {beside}
      {person && !pane && <div className="stride-season__rest" ref={slot} />}
      {!failed && pane && (
        <Touches of={guild} title={MY_PROFILE} paint="black">
          <div ref={slot} />
        </Touches>
      )}
    </>
  );
}

/** The first name over the rest. A long double surname breaks at its hyphen. */
function posterName(name: string) {
  const [first = "", ...others] = name.split(/\s+/);
  const last = others.join(" ");
  const at = last.length > 13 ? last.indexOf("-") : -1;
  if (at > 0) return [first, last.slice(0, at + 1), last.slice(at + 1)];
  return last ? [first, last] : [first];
}

/** The person as a poster: the sweater, the name, where they play and for whom. */
function Card({
  person,
  teams,
  team,
  look,
  draft,
}: {
  person: Read<PlayerMe>;
  teams: ReturnType<typeof profileTeams>;
  team: ReturnType<typeof profileTeams>[number] | undefined;
  look: ReturnType<typeof lookOf>;
  draft?: Draft;
}) {
  const { registration } = person;
  const name = (draft?.name ?? registration.name).trim() || person.name;
  const number =
    draft?.number ||
    (person.registered ? team?.numeral || registration.number : "") ||
    "";
  const plays = positionWords(person);
  const custom = teams.length ? "" : registration.customTeam;
  return (
    <>
      <div className="stride-season__none stride-me__card">
        <Sweater
          number={number}
          name={person.registered || draft?.name ? name : undefined}
          label={[name, number].filter(Boolean).join(", ") || "Your sweater"}
          colors={look.dark}
        />
        {person.registered && name ? (
          <Poster as="h2" lines={posterName(name)} />
        ) : (
          <Poster as="h2" lines={["Pick your", "number"]} />
        )}
        {person.registered && plays && (
          <p className="stride-me__plays">{plays}</p>
        )}
      </div>
      {(teams.length > 0 || custom) && (
        <section
          className="stride-season__card-foot stride-me__teams"
          data-registering={!person.registration.registered || undefined}
          aria-label="Teams"
          {...paintProps(look.foot)}
        >
          <ul>
            {teams.map((row) => {
              const role = roleName(row.role);
              return (
                <li key={row.id}>
                  <Crest team={clubCrest(row)} size={36} decorative />
                  <b>{row.name}</b>
                  {role && (
                    <abbr title={role}>
                      <span aria-hidden>{role[0]}</span>
                      <span className="sr-only">{role}</span>
                    </abbr>
                  )}
                  {row.numeral && (
                    <strong>
                      <span className="sr-only">Number </span>
                      {row.numeral}
                    </strong>
                  )}
                </li>
              );
            })}
            {custom && (
              <li>
                <Crest team={{ name: custom }} size={36} decorative />
                <b>{custom}</b>
                {registration.number && (
                  <strong>
                    <span className="sr-only">Number </span>
                    {registration.number}
                  </strong>
                )}
              </li>
            )}
          </ul>
        </section>
      )}
    </>
  );
}

/** Turned from narrow to wide, what is typed goes along into the pane. */
function useBox() {
  const [box] = useState(() => {
    if (typeof document === "undefined") return;
    const made = document.createElement("div");
    made.className = "stride-me__side";
    return made;
  });
  const slot = useCallback(
    (at: HTMLElement | null) => {
      if (at && box) at.appendChild(box);
    },
    [box],
  );
  return [box, slot] as const;
}
