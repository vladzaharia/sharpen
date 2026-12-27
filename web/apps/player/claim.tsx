import { Check, Hourglass, X } from "lucide-react";
import { Fragment, useLayoutEffect, useRef } from "react";
import {
  Button,
  Climb,
  Crest,
  outcome as finish,
  Group,
  Plate,
  Poster,
  Sweater,
} from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { wearOf } from "../../../packages/ui/src/wear";
import {
  CLAIM_CONTESTED,
  CLAIM_LINKED,
  CLAIM_PROMPT,
  CLAIM_TAKEN,
  CLAIM_WAITING,
  NOT_ME,
  THATS_ME,
} from "../../../src/copy";
import { useRemembered } from "../../shell/memory";
import { Styles } from "../../shell/styles";
import { useWorkspace } from "../../workspace";
import type { LeagueSuggestion, PlayerMe } from "./api";
import claimCss from "./claim.css?url";
import { type Claimed, merged, type Said } from "./claim-state";
import claimsCss from "./claims.css?url";
import { useNeedsSignal } from "./next/signal";
import { teamPaint } from "./next/words";
import { useProfileWrite } from "./shared";

const NONE: Record<string, Claimed> = {};

/** Who the league says this may be, and what became of each answer. An answer stays in sight
 * after the server has taken its row away. */
function useClaims(person: PlayerMe) {
  const { guild } = useWorkspace();
  const { busy, write } = useProfileWrite();
  const [kept, setKept] = useRemembered(`stride.claim.${guild}`, NONE);
  const claims = merged(person.leagueSuggestions, kept);
  const say = (row: LeagueSuggestion, said: Said) => {
    const at = claims.findIndex((claim) => claim.row.target === row.target);
    setKept((before) => ({ ...before, [row.target]: { row, said, at } }));
  };
  return {
    busy,
    noSignal: useNeedsSignal("Your answer needs a signal"),
    claims,
    async claim(row: LeagueSuggestion) {
      const outcome = await write(
        row.target,
        "league-claim",
        { target: row.target },
        { waitForRead: true },
      );
      if (!outcome.ok) return;
      // Every answer stands on the record itself.
      const result = outcome.data.claim;
      say(
        row,
        result === "linked" || result === "contested" || result === "taken"
          ? result
          : "asked",
      );
    },
    async deny(row: LeagueSuggestion) {
      const outcome = await write(
        row.target,
        "league-not-me",
        { target: row.target },
        { waitForRead: true },
      );
      if (!outcome.ok) return;
      say(row, "no");
    },
    seen: (row: LeagueSuggestion) =>
      setKept(({ [row.target]: _, ...others }) => others),
  };
}

const SAID: Record<Said, string> = {
  asked: CLAIM_WAITING,
  contested: CLAIM_CONTESTED,
  taken: CLAIM_TAKEN,
  linked: CLAIM_LINKED,
  no: "Not you",
};
const signOf = (said: Said) =>
  said === "linked" ? (
    <Check aria-hidden />
  ) : said === "no" || said === "taken" ? (
    <X aria-hidden />
  ) : (
    <Hourglass aria-hidden />
  );

type Answering = Pick<
  ReturnType<typeof useClaims>,
  "busy" | "noSignal" | "claim" | "deny"
>;

/** One record: whose it may be over the whole line, and beneath it the two answers. */
function Candidate({
  row,
  said,
  busy,
  noSignal,
  claim,
  deny,
}: { row: LeagueSuggestion; said?: Said } & Answering) {
  return (
    <li data-wear={wearOf(row.target)}>
      <Plate
        number={row.numeral}
        name={row.name}
        label={row.numeral || undefined}
      />
      <b>
        {row.name}
        <small>{[row.teamName, row.league].filter(Boolean).join(", ")}</small>
      </b>
      {row.logo && (
        <Crest
          team={{ name: row.teamName, logoUrl: row.logo, colour: row.color }}
          size={40}
          decorative
        />
      )}
      {said ? (
        <span className="stride-claims__said" role="status">
          {signOf(said)}
          {SAID[said]}
        </span>
      ) : (
        <span className="stride-claims__answer">
          <Button
            variant="primary"
            blocked={noSignal}
            disabled={busy !== null}
            aria-label={`${THATS_ME}: ${row.name}`}
            onClick={() => void claim(row)}
          >
            {THATS_ME}
          </Button>
          <Button
            blocked={noSignal}
            disabled={busy !== null}
            aria-label={`${NOT_ME}: ${row.name}`}
            onClick={() => void deny(row)}
          >
            {NOT_ME}
          </Button>
        </span>
      )}
    </li>
  );
}

/** On Next: every record that may be this person, each answered in its own line. */
export function ClaimRows({ person }: { person: PlayerMe }) {
  const { claims, seen: _, ...answering } = useClaims(person);
  if (!claims.length) return null;
  return (
    <section
      className="stride-claims stride-join__claims"
      aria-label={CLAIM_PROMPT}
    >
      <Styles href={claimsCss} />
      <Climb>{CLAIM_PROMPT}</Climb>
      <ul>
        {claims.map((one) => (
          <Candidate key={one.row.target} {...one} {...answering} />
        ))}
      </ul>
    </section>
  );
}

const CARD: Record<Exclude<Said, "no">, string[]> = {
  asked: ["Asked"],
  contested: ["Two", "of you"],
  taken: ["Taken"],
  linked: ["That’s", "you"],
};

/** Linking draws the profile anew, and nobody is cheered twice. */
const cheered = new Set<string>();

/** What the person said about one record: its sweater, and who has to agree. */
function ClaimCard({
  row,
  said,
}: {
  row: LeagueSuggestion;
  said: Exclude<Said, "no">;
}) {
  const card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (said !== "linked" || !card.current || cheered.has(row.target)) return;
    cheered.add(row.target);
    void finish(card.current, { kind: "sub" });
  }, [said, row.target]);
  const paint = teamPaint(row.color);
  return (
    <div
      ref={card}
      className="stride-claim"
      data-said={said}
      data-tour={
        said === "asked" || said === "contested"
          ? "player-claim-pending"
          : undefined
      }
      {...paintProps(said === "taken" ? "steel" : paint)}
    >
      <div className="stride-claim__say">
        <Poster
          as="p"
          lede={[row.teamName, row.league].filter(Boolean).join(", ")}
          lines={CARD[said]}
          cap={0.13}
          width={0.56}
        />
      </div>
      <Sweater
        className="stride-claim__sweater"
        number={row.numeral}
        name={row.name}
        colors={
          row.color ? { primary: row.color, secondary: "#ffffff" } : undefined
        }
        label={row.name}
      />
      <p className="stride-claim__line" role="status">
        {SAID[said]}
      </p>
    </div>
  );
}

/** On the profile: what waits on somebody stands as a card, the rest is asked about. */
export function Claims({ person }: { person: PlayerMe }) {
  const { claims, seen, ...answering } = useClaims(person);
  const { busy, noSignal, deny } = answering;
  const open = claims.filter(({ said }) => said !== "no");
  const answered = open.filter(({ said }) => said);
  // A record that waits on somebody else leaves the others to be answered.
  const settled = answered.some(
    ({ said }) => said === "taken" || said === "linked",
  );
  const asked = settled ? [] : open.filter(({ said }) => !said);
  if (!open.length) return null;
  return (
    <>
      <Styles href={claimsCss} />
      <Styles href={claimCss} />
      <Group
        className="stride-claims"
        name={CLAIM_PROMPT}
        data-tour={answered.length ? undefined : "player-claim"}
      >
        {answered.map(({ row, said }) =>
          said && said !== "no" ? (
            <Fragment key={row.target}>
              <ClaimCard row={row} said={said} />
              {said === "asked" || said === "contested" ? (
                <Button
                  wide
                  blocked={noSignal}
                  disabled={busy !== null}
                  onClick={() => void deny(row)}
                >
                  {NOT_ME}
                </Button>
              ) : (
                <Button wide onClick={() => seen(row)}>
                  Got it
                </Button>
              )}
            </Fragment>
          ) : null,
        )}
        {asked.length > 0 && (
          <ul>
            {asked.map((one) => (
              <Candidate key={one.row.target} {...one} {...answering} />
            ))}
          </ul>
        )}
      </Group>
    </>
  );
}
