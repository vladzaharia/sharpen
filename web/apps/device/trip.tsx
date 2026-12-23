import { useQuery } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { Compass } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import {
  Actions,
  Foot,
  Notice,
  Poster,
  RowList,
  toast,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import type { Paint } from "../../../packages/ui/src/paint";
import type { Agenda, Plan } from "../../../src/mobile/model";
import { driveKey, type Preferences } from "../../../src/mobile/planner";
import { useSessionClock } from "../../session-clock";
import { DetailsPlace, Place } from "../../shell/place";
import { Task, Touches } from "../../shell/side";
import { Failure, Pending } from "../../ui";
import { usePageDefaults, usePageDetail } from "../../use-page-search";
import { useWorkspace } from "../../workspace";
import { gameQuery } from "../player/api";
import { FindIce } from "../player/next/clear";
import { ROW } from "../player/rows";
import { failureText } from "./bridge";
import type { Phone } from "./context";
import deviceStyles from "./device.css?url";
import { Drive } from "./drive";
import { useCommand } from "./phone";
import { canEstimate, firstTrip, savedDrive, upcoming } from "./plans";
import { Road } from "./road";
import roadStyles from "./road.css?url";
import { nightOf } from "./road-map";
import styles from "./trip.css?url";
import { Alone, CalendarAction } from "./trip-alone";
import { planName, TripRow } from "./trip-list";
import { WithPhone } from "./trip-night";
import { SETTING_PAGES, type SettingPage, TripSettings } from "./trip-settings";
import { TripStage } from "./trip-stage";
import { OpenGame } from "./trip-tools";
import { changedWords, lostTrip } from "./trip-words";

/** The way to the ice and back: the trip that the address names, or the next one. */
export default function TripPage({ phone }: { phone: Phone }) {
  const { snapshot, agenda, settings, status } = phone;
  const { trip: chosen } = useSearch({ strict: false });
  const { serverClock } = useWorkspace();
  const detail = usePageDetail("preference", ["trip"]);
  const page = detail.value?.split(".")[1];
  const command = useCommand(phone);
  const { pending, problem, setProblem } = command;
  const options = useMemo(
    () =>
      snapshot
        ? upcoming(snapshot, !phone.native || phone.supports("gameDay"))
        : [],
    [snapshot, phone],
  );
  const plan = chosen
    ? options.find(({ id }) => id === chosen)
    : firstTrip(options);
  const now =
    useSessionClock(
      options.map(({ start }) => ({ startsAt: start / 1000 })),
      agenda?.zone,
      serverClock,
    ) * 1000;
  const lost = plan ? undefined : lostTrip(snapshot?.plans ?? [], chosen);
  // The trip the address names that is no longer ahead: cancelled, over or removed.
  const past =
    chosen && !plan
      ? snapshot?.plans.find(({ id }) => id === chosen)
      : undefined;
  usePageDefaults({
    trip: snapshot && agenda && !phone.failed ? plan?.id : undefined,
  });
  const back = () => {
    setProblem("");
    detail.back("trips");
  };
  const choose = (id: string) => {
    setProblem("");
    detail.open("trips", { trip: id });
  };
  const [worn, setWorn] = useState<Paint>("accent");
  if (phone.unavailable)
    return (
      <Shut>
        <Poster lines={["No trips here"]} />
        <Notice tone="warning">{phone.unavailable}</Notice>
      </Shut>
    );
  if (!snapshot || !agenda)
    return (
      <Shut>
        {phone.loading ? (
          <Pending page />
        ) : (
          <Failure
            error={new Error("Couldn’t refresh trips.")}
            retry={phone.refresh}
          />
        )}
      </Shut>
    );
  const blocked =
    !!pending ||
    phone.failed ||
    (phone.native && phone.checkedAt !== snapshot.at);
  const save = (value: Preferences) => {
    if (!phone.save(value)) return setProblem("Couldn’t save on this device.");
    back();
    toast(
      plan && savedDrive(value, plan)
        ? "Drive time saved for this trip."
        : "Usual drive time restored.",
      "neutral",
    );
  };
  const failed = phone.failed
    ? "Couldn’t refresh trips."
    : status && !status.ok && !problem
      ? failureText(status.error) || "Couldn’t refresh plans."
      : snapshot.incomplete?.length
        ? "Some plans couldn’t be refreshed."
        : undefined;
  const setting = SETTING_PAGES.find((name) => name === page);
  const trouble = (failed || problem) && (
    <div className="device-trip__trouble">
      {failed && (
        <Notice tone="warning">
          {failed}{" "}
          <button
            type="button"
            className={buttonClass({ variant: "quiet" })}
            disabled={phone.refreshing}
            onClick={phone.refresh}
          >
            Try again
          </button>
        </Notice>
      )}
      {problem && page !== "drive" && !setting && (
        <Notice tone="error">{problem}</Notice>
      )}
    </div>
  );
  const withPhone = (
    <WithPhone
      now={now}
      phone={phone}
      agenda={agenda}
      snapshot={snapshot}
      command={command}
      blocked={blocked}
      times={() => detail.open("trips.times")}
    />
  );
  if (setting)
    return (
      <TripSettings
        page={setting}
        phone={phone}
        agenda={agenda}
        snapshot={snapshot}
        plan={plan}
        options={options}
        now={now}
        command={command}
        blocked={blocked}
        trouble={failed && trouble}
        open={(to?: SettingPage) => {
          if (!to) return back();
          setProblem("");
          if (to === "times") detail.back("trips.times");
          else detail.open(`trips.${to}`);
        }}
        choose={choose}
        tag={detail.value?.split(".")[2] === "rink" ? "rink" : "bag"}
        showTag={(kind) =>
          detail.open(kind === "rink" ? "trips.tags.rink" : "trips.tags")
        }
      />
    );
  return (
    <Place
      bare
      id="trip"
      title="Trip"
      paint={plan ? worn : options.length || lost ? "steel" : "accent"}
    >
      <link rel="stylesheet" href={roadStyles} precedence="trip" />
      <link rel="stylesheet" href={styles} precedence="trip" />
      {plan ? (
        <TripStage
          key={plan.id}
          plan={plan}
          options={options}
          agenda={agenda}
          snapshot={snapshot}
          phone={phone}
          command={command}
          blocked={blocked}
          trouble={trouble}
          wear={setWorn}
          open={(to) => {
            setProblem("");
            detail.open(`trips.${to}`);
          }}
          choose={choose}
        />
      ) : options.length || lost ? (
        <>
          <Alone paint="steel" name="Trip">
            <Changed
              id={chosen}
              plan={past}
              agenda={agenda}
              left={options.length}
              now={now}
            />
            {trouble}
            {!!options.length && (
              <div className="device-trip__choices">
                <RowList label="Trips" cells={ROW}>
                  {options.map((other) => (
                    <TripRow
                      key={other.id}
                      plan={other}
                      now={now}
                      choose={choose}
                    />
                  ))}
                </RowList>
              </div>
            )}
            <Foot>
              <Actions>
                {chosen && <Opened id={chosen} agenda={agenda} />}
                <CalendarAction />
                <DetailsPlace />
              </Actions>
            </Foot>
          </Alone>
          <Touches of="trip" title="Trips">
            {withPhone}
          </Touches>
        </>
      ) : (
        <>
          <Alone paint="accent" name="Tonight">
            <Poster lines={["Night off"]} cap={0.3} />
            <QuietRoad now={now} />
            {trouble}
            <Foot>
              <FindIce main sign={<Compass aria-hidden />} />
              <Actions>
                <CalendarAction />
                <DetailsPlace />
              </Actions>
            </Foot>
          </Alone>
          <Touches of="trip" title="Trips">
            {withPhone}
          </Touches>
        </>
      )}
      {page === "list" && (
        <Task title="Trips" onClose={back}>
          <RowList label="Trips" cells={ROW}>
            {options.map((other) => (
              <TripRow key={other.id} plan={other} now={now} choose={choose} />
            ))}
          </RowList>
        </Task>
      )}
      {page === "drive" && plan && canEstimate(plan, now) && (
        <Task title="Drive time" onClose={back} busy={!!pending}>
          <link rel="stylesheet" href={deviceStyles} precedence="trip" />
          <div className="device-trip-drive">
            <Drive
              key={driveKey(plan) + JSON.stringify(savedDrive(settings, plan))}
              plan={plan}
              agenda={agenda}
              phone={phone}
              // Minutes are saved on the page, also while the phone app waits for the plan.
              blocked={!!pending || phone.failed}
              save={save}
              command={command}
            />
            {problem && <Notice tone="error">{problem}</Notice>}
          </div>
        </Task>
      )}
    </Place>
  );
}

/** The game the address names, also when the phone no longer has a plan for it. */
const namedGame = (id: string | undefined, agenda: Agenda) =>
  agenda.entries.find((e) => e.plan.id === id)?.gameId ??
  (id?.startsWith("game-") ? id.slice("game-".length) : undefined);
function useNamedGame(id: string | undefined, agenda: Agenda) {
  const { guild } = useWorkspace();
  const gameId = namedGame(id, agenda);
  const read = useQuery({
    ...gameQuery(guild, gameId ?? ""),
    enabled: !!gameId,
  }).data;
  return read?.game.id === gameId ? read?.game : undefined;
}
/** Which game, and what became of it. Nothing counts down to it. */
function Changed({
  id,
  plan,
  agenda,
  left,
  now,
}: {
  id?: string;
  plan?: Plan;
  agenda: Agenda;
  left: number;
  now: number;
}) {
  const row = useNamedGame(id, agenda);
  const said = changedWords(plan, row, now);
  if (!said)
    return (
      <Poster
        lede="That plan changed"
        lines={[left ? "Choose another" : "Night off"]}
      />
    );
  const name = said.name ?? (plan ? planName(plan) : undefined);
  return (
    <Poster
      lede={said.moved ? `${name} is now` : name}
      lines={said.lines}
      aside={said.aside}
    />
  );
}
/** The way to the game needs no read, so it stands without a signal too. */
function Opened({ id, agenda }: { id: string; agenda: Agenda }) {
  const gameId = namedGame(id, agenda);
  return gameId ? <OpenGame id={gameId} /> : null;
}

/** Before there is a trip to show. */
function Shut({ children }: { children: ReactNode }) {
  return (
    <Place bare id="trip" title="Trip" paint="steel">
      <link rel="stylesheet" href={roadStyles} precedence="trip" />
      <link rel="stylesheet" href={styles} precedence="trip" />
      <Alone paint="steel" name="Trip">
        {children}
      </Alone>
    </Place>
  );
}
const nobody = () => "";
/** The road on a night without a trip: nobody drives, no hour is named. */
function QuietRoad({ now }: { now: number }) {
  const minute = 60_000;
  // The scene is drawn once: the hour of opening the page.
  const [night] = useState(() =>
    nightOf(
      {
        leave: now,
        arrive: now + 30 * minute,
        start: now + 60 * minute,
        end: now + 120 * minute,
      } as Plan,
      5,
    ),
  );
  return (
    <div className="device-trip" data-part="none">
      <Road night={night} at={12} empty say={nobody} seek={nobody} />
    </div>
  );
}
