import { useQuery } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import {
  ImageUp,
  Keyboard,
  RefreshCw,
  ScanLine,
  Search,
  X,
} from "lucide-react";
import { useState } from "react";
import {
  Action,
  Button,
  Keypad,
  Menu,
  MenuItem,
  Poster,
  Sweater,
  toast,
} from "../../../../packages/ui/src";
import { feel } from "../../../../packages/ui/src/feel";
import { wearOf } from "../../../../packages/ui/src/wear";
import { clock } from "../../../../src/core/game-clock";
import { playerHollow } from "../../../../src/hollows";
import type { Profile } from "../../../../src/profiles";
import {
  ApiError,
  directoryQuery,
  type EventRoster,
  profileQuery,
} from "../../../client";
import { useWrite } from "../../../use-write";
import { useWorkspace } from "../../../workspace";
import { finishedWork, slotWord, wearing } from "../jobs";
import { inches } from "./art";
import { useBenchState, useNeedsSignal } from "./context";
import { Glove, Picks } from "./pair";
import { Fault, Retry } from "./state";

const LONGEST_NUMBER = 3;

import { grindPaths } from "../../../routes";

type Found = {
  id: string;
  name: string;
  team?: string;
  profile?: Profile;
};

export function WalkInBody({
  event,
  leave,
}: {
  event?: EventRoster;
  /** Missing where there is no bench to go back to. */
  leave?: () => void;
}) {
  const bench = useBenchState();
  const { guild } = useWorkspace();
  // A tour tells Walk-in's own page from Walk-in standing on the bench.
  const alone = useLocation({
    select: (l) => l.pathname === grindPaths.walkIn,
  });
  const [number, setNumber] = useState("");
  const [picked, setPicked] = useState<string>();
  const [hollow, setHollow] = useState<string>();
  const noSignal = useNeedsSignal("Finding a player needs a signal");
  const search = useQuery({
    ...directoryQuery(guild, "", 0, false, number),
    enabled: !!number,
  });
  const here = event && number ? wearing(event, number) : [];
  const found: Found[] = here.map((entry) => ({
    id: entry.user_id,
    name: entry.name,
  }));
  if (number)
    for (const profile of search.data?.profiles ?? [])
      if (!found.some(({ id }) => id === profile.discord_id))
        found.push({
          id: profile.discord_id,
          name: profile.name,
          team: profile.team_name ?? undefined,
          profile,
        });
  // The roster alone cannot say that one person is the only wearer.
  const asking = !!number && search.isPending && search.isFetching;
  const player =
    found.length === 1 && !asking
      ? found[0]
      : found.find(({ id }) => id === picked);
  const among = found.map(({ id, name }) => ({ user_id: id, name, number }));
  const slot = (person: (typeof among)[number]) =>
    event && slotWord(event, person, among);
  const waits = !!player && !!event?.order.includes(player.id);
  const done =
    player && !waits && event
      ? finishedWork(event).find((item) => item.player === player.id)
      : undefined;
  const read = useQuery({
    ...profileQuery(guild, player?.id),
    enabled: !!player && !waits && !done,
  });
  const context = player && read.data;
  const profile = context
    ? context.profile
    : (player?.profile ??
      search.data?.profiles.find(
        ({ discord_id }) => discord_id === player?.id,
      ));
  const usual = profile && playerHollow(profile);
  const chosen = hollow ?? usual ?? "";
  // Fails at once without a signal: a walk-in held back would be added later, unasked.
  const write = useWrite(guild, context?.csrf ?? "", true, "always");
  const type = (value: string) => {
    write.reset();
    setNumber(value);
    setPicked(undefined);
    setHollow(undefined);
  };
  async function add() {
    if (!event || !player || !context) return;
    try {
      await write.mutateAsync({
        action: "walkin-add",
        profileId: player.id,
        sessionId: event.id,
        hollow: chosen,
      });
      feel("success");
      toast(`${player.name} is on the bench`, "success");
      bench.show(player.id);
    } catch {
      feel("failure");
    }
  }
  const searching = !!number && search.isPending && !found.length;
  const main = !number ? (
    <Button variant="primary" size="big" wide disabled>
      Add
    </Button>
  ) : waits && player ? (
    <Button
      variant="primary"
      size="big"
      wide
      onClick={() => bench.show(player.id)}
    >
      {`Open ${player.name}`}
    </Button>
  ) : done ? (
    <Button
      variant="primary"
      size="big"
      wide
      onClick={() => bench.details(done.player)}
    >
      Open receipt
    </Button>
  ) : player ? (
    <Button
      variant="primary"
      size="big"
      wide
      blocked={noSignal}
      working={write.isPending}
      disabled={
        !context ||
        write.isSuccess ||
        !bench.canWork ||
        !!bench.fault ||
        (!!event && !chosen)
      }
      onClick={() =>
        event ? void add() : context && bench.pick(context.profile)
      }
    >
      {event ? `Add ${player.name}` : `Open ${player.name}`}
    </Button>
  ) : found.length || !number ? (
    <Button variant="primary" size="big" wide disabled>
      Add
    </Button>
  ) : (
    <Button
      variant="primary"
      size="big"
      wide
      blocked={noSignal}
      disabled={searching}
      onClick={bench.onFind}
    >
      Find by name
    </Button>
  );
  const word = done
    ? `Already recorded at ${clock(done.at / 1000, bench.zone)}`
    : waits
      ? "On the bench"
      : player
        ? context && !usual && !hollow
          ? "No hollow yet"
          : undefined
        : number && !searching && !found.length && !search.isError
          ? "Nobody wears that"
          : undefined;
  const unread = search.error ?? (player ? read.error : null);
  const refused =
    write.error instanceof ApiError && write.error.status < 500
      ? write.error.message
      : "Couldn’t save";
  return (
    <div className="grind-bench__walkin">
      {bench.fault ??
        (write.error ? (
          <Fault
            said={refused}
            fix={<Button onClick={() => void add()}>Try again</Button>}
          />
        ) : (
          unread &&
          !noSignal && (
            <Fault
              said="Couldn’t load players"
              fix={
                <Retry
                  onClick={() => void (search.error ? search : read).refetch()}
                />
              }
            />
          )
        ))}
      <div className="grind-bench__typed" aria-live="polite">
        <div className="grind-bench__who">
          <Poster
            as="p"
            lines={[player?.name ?? (number || "Number?")]}
            cap={0.16}
          />
          <div className="grind-bench__match">
            {done?.sharpened && <p>{inches(done.hollow)}</p>}
            {word && (done ? <small>{word}</small> : <p>{word}</p>)}
            {!word && player && chosen && (
              <>
                <p>{inches(chosen)}</p>
                {profile?.current_hollow &&
                  profile.current_hollow !== chosen && (
                    <small>was {inches(profile.current_hollow)}</small>
                  )}
              </>
            )}
          </div>
        </div>
        <Sweater
          number={number || null}
          name={player?.name}
          className="grind-bench__sweater"
          colors={profile?.team?.jerseyColors?.home}
        />
      </div>
      {found.length > 1 && !player && (
        <ul className="grind-bench__rows">
          {found.map((item, index) => {
            const at = slot(among[index] as (typeof among)[number]);
            const fact = [item.team, at].filter(Boolean).join(", ");
            return (
              <li key={item.id} data-wear={wearOf(item.id)}>
                <button type="button" onClick={() => setPicked(item.id)}>
                  <span>
                    <strong>{item.name}</strong>
                    {fact && <small>{fact}</small>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {event && player && context && !usual && !waits && !done && (
        <Picks
          catalog={context.hollows}
          rings={context.equipment?.rings}
          value={hollow ?? ""}
          onPick={setHollow}
        />
      )}
      <div
        className="grind-bench__keys"
        data-tour={alone ? "grind-find" : "grind-add-find"}
        data-tour-control="input"
      >
        <Keypad
          label="Jersey number"
          value={number}
          onChange={type}
          length={LONGEST_NUMBER}
        />
        <div className="grind-bench__main">{main}</div>
        <Glove>
          <Action
            sign={<ScanLine aria-hidden />}
            disabled={!bench.canWork || !!bench.fault}
            data-tour={
              alone ? "grind-label-options" : "grind-add-label-options"
            }
            onClick={bench.onScan}
          >
            Scan
          </Action>
          <Action sign={<Search aria-hidden />} onClick={bench.onFind}>
            By name
          </Action>
          <Action
            sign={<RefreshCw aria-hidden />}
            data-tour={alone ? "grind-target" : "grind-add-target"}
            onClick={bench.onSwitch}
          >
            Session
          </Action>
          {leave ? (
            <Action sign={<X aria-hidden />} onClick={leave}>
              Cancel
            </Action>
          ) : (
            <Menu
              label="Code"
              side="top"
              trigger={<Action sign={<Keyboard aria-hidden />}>Code</Action>}
            >
              <MenuItem onClick={bench.onCode}>
                <Keyboard size={18} aria-hidden /> Enter code
              </MenuItem>
              <MenuItem onClick={bench.onImage}>
                <ImageUp size={18} aria-hidden /> Scan image
              </MenuItem>
            </Menu>
          )}
        </Glove>
      </div>
    </div>
  );
}
