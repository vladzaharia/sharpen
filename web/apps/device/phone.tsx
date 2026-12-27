import { CalendarCog, MapPin, Radio } from "lucide-react";
import {
  type ComponentProps,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  deviceKey,
  deviceScope,
  gameKey,
  type Plan,
} from "../../../src/mobile/model";
import { checkRange, clashes } from "../../../src/mobile/planner";
import type { TaskProps } from "../../shell/side";
import { Button, Notice, Pending, Sheet } from "../../ui";
import { usePageDetail } from "../../use-page-search";
import { tabletMedia } from "../../use-tablet-up";
import type { Game } from "../gameday/ops";
import { SideTask } from "../step";
import { type Feature, failureText, type Reply } from "./bridge";
import { type Phone, usePhone } from "./context";
import styles from "./device.css?url";
import { canFollow, followLabel } from "./plans";

export const PhoneSettings = lazy(() => import("./settings"));

export const menu = {
  trips: "Upcoming trips",
  schedule: "Team schedule",
  drive: "Drive estimate",
  times: "Travel times",
  ice: "Find ice",
  calendar: "Calendar sync",
  filters: "Calendar choices",
  alerts: "Notifications",
  device: "Phone features",
  kit: "Bag and rink tags",
};
export type PreferencePage = keyof typeof menu;

function SideLayer({
  title,
  back,
  onClose,
  busy,
  footer,
  className,
  children,
}: ComponentProps<typeof Sheet> & Pick<TaskProps, "back">) {
  return (
    <SideTask
      title={title}
      paint="steel"
      back={back}
      onClose={onClose}
      busy={busy}
      footer={footer}
      className={className}
    >
      <link rel="stylesheet" href={styles} precedence="trip" />
      <div className="phone-step">{children}</div>
    </SideTask>
  );
}

export function PreferenceSheet({
  phone,
  page,
  chosen,
  close,
}: {
  phone: Phone;
  page: PreferencePage;
  chosen?: string;
  close: () => void;
}) {
  // A phone has it as a sheet; from a tablet up it stands at the side. The same layer stays
  // while it's open, so rotating or resizing keeps drafts.
  const [Layer] = useState(() => (tabletMedia().matches ? SideLayer : Sheet));
  return (
    <Suspense
      fallback={
        <Layer title={menu[page]} onClose={close}>
          <Pending />
        </Layer>
      }
    >
      <PhoneSettings
        Layer={Layer}
        phone={phone}
        initial={page}
        chosen={chosen}
        close={close}
      />
    </Suspense>
  );
}

export function useCommand(phone: Phone) {
  const [pending, setPending] = useState<Feature>();
  const lock = useRef(false);
  const [failure, setFailure] = useState<{
    message: string;
    action?: Feature;
  }>();
  const setProblem = (message: string, action?: Feature) =>
    setFailure(message ? { message, action } : undefined);
  async function run(
    command: Feature,
    options: Parameters<Phone["request"]>[1],
  ): Promise<Reply | undefined> {
    if (lock.current) return;
    lock.current = true;
    setPending(command);
    setProblem("");
    try {
      const response = await phone.request(command, options);
      if (!response.ok) {
        setProblem(failureText(response.error, command), command);
        if (response.error === "stale") phone.refresh();
      }
      return response;
    } finally {
      setPending(undefined);
      lock.current = false;
    }
  }
  return {
    pending,
    problem: failure?.message,
    failedAction: failure?.action,
    setProblem,
    run,
  };
}

function PrivateClash({ phone, plan }: { phone: Phone; plan: Plan }) {
  const { agenda, snapshot, checkedAt, request } = phone;
  const [result, setResult] = useState<{ key: string; busy?: boolean }>();
  const useCalendar = phone.settings.check && phone.supports("conflicts");
  const range = checkRange(plan, agenda?.entries ?? []);
  const key = JSON.stringify([range, checkedAt]);
  const ready =
    useCalendar && !!snapshot && checkedAt === snapshot.at && !phone.failed;
  useEffect(() => {
    if (!ready || !agenda) return;
    let current = true;
    const query = () => {
      void request("conflicts", {
        enabled: false,
        ranges: [checkRange(plan, agenda.entries)],
      }).then((reply) => {
        if (current)
          setResult({
            key,
            busy: reply.ok ? reply.busy?.includes(plan.id) : undefined,
          });
      });
    };
    query();
    window.addEventListener("focus", query);
    return () => {
      current = false;
      window.removeEventListener("focus", query);
    };
  }, [ready, request, agenda, key, plan]);
  if (snapshot && clashes(range, snapshot.plans))
    return (
      <Notice tone="warning">Another hockey trip overlaps this one.</Notice>
    );
  if (!useCalendar || result?.key !== key || !ready) return null;
  if (result.busy === undefined)
    return <Notice tone="warning">Couldn’t check your calendars.</Notice>;
  return result.busy ? (
    <Notice tone="warning">Your calendar is busy during this trip.</Notice>
  ) : null;
}

type RallyGame = Pick<
  Game,
  "id" | "guildId" | "teamId" | "viewer" | "startsAt" | "status"
>;
type Match = { gameId: string; startsAt: number } | { game: RallyGame };

// A game screen and the phone refresh independently. Never apply an action
// from an older screen to a moved game, a different team or another account.
function gamePlan(phone: Phone, match: Match) {
  const { snapshot, agenda } = phone;
  if (!snapshot || !agenda) return;
  const { id, startsAt } =
    "game" in match
      ? match.game
      : { id: match.gameId, startsAt: match.startsAt };
  const plan = snapshot.plans.find((p) => p.id === gameKey(id));
  if (!plan || plan.cancelled || plan.start !== startsAt * 1000) return;
  if ("game" in match) {
    const { guildId, teamId, viewer, status } = match.game;
    if (
      agenda.app !== "gameday" ||
      !viewer?.discordId ||
      (status !== "scheduled" && status !== "final") ||
      snapshot.guild !== guildId ||
      snapshot.scope !== deviceScope(guildId, viewer.discordId) ||
      plan.teamId !== deviceKey(guildId, teamId)
    )
      return;
  } else if (agenda.app !== "player") return;
  return plan;
}

/** What the phone knows against a trip that is still ahead. It stands on the page,
 * beside the answer, and not only with the trip's controls. */
export function TripClash(match: Match) {
  const phone = usePhone();
  if (!phone?.native || phone.agenda?.app !== "player") return null;
  const { snapshot } = phone;
  const plan = gamePlan(phone, match);
  if (!snapshot || !plan || plan.start <= snapshot.at) return null;
  return <PrivateClash phone={phone} plan={plan} />;
}

export function PhoneButton({
  returning = false,
  ...match
}: Match & { returning?: boolean }) {
  const phone = usePhone();
  const detail = usePageDetail("preference", ["trip"]);
  if (!phone?.native) return null;
  const { snapshot } = phone;
  const plan = gamePlan(phone, match);
  if (!snapshot || !plan) return null;
  const player = phone.agenda?.app === "player";
  const page = player ? "trips" : "schedule";
  const follow =
    phone.supports("gameDay") &&
    (!phone.failed || phone.status?.following === plan.id) &&
    canFollow(plan, snapshot, phone);
  if (returning && !follow) return null;
  if (!player && returning)
    return <CommandButton phone={phone} action="follow" plan={plan} />;
  const details = (
    <Button
      aria-haspopup="dialog"
      onClick={() => {
        phone.refresh();
        detail.open(page, { trip: plan.id });
      }}
    >
      {player ? (
        <MapPin size={16} aria-hidden />
      ) : (
        <CalendarCog size={16} aria-hidden />
      )}{" "}
      {player ? "Trip" : "Team schedule"}
    </Button>
  );
  return (
    <>
      {follow ? (
        <div className="phone-trip">
          {details}
          <CommandButton phone={phone} action="follow" plan={plan} />
        </div>
      ) : (
        details
      )}
      {/* A player's trip is a page of its own, which takes this one's place. */}
      {!player && detail.value?.split(".")[0] === page && (
        <PreferenceSheet
          phone={phone}
          page={page}
          chosen={plan.id}
          close={detail.close}
        />
      )}
    </>
  );
}

export function RallyActions({
  game,
  rollCall,
  published,
}: {
  game: RallyGame;
  rollCall?: boolean;
  published?: number;
}) {
  const phone = usePhone();
  if (!phone?.native || !phone.snapshot || phone.failed) return null;
  const plan = gamePlan(phone, { game });
  if (!plan) return null;
  const playing =
    game.status !== "final" && !plan.final && phone.snapshot.at < plan.end;
  const follow = phone.supports("gameDay")
    ? canFollow(plan, phone.snapshot, phone)
    : playing && rollCall && phone.supports("follow") && plan.roll?.active;
  const print =
    playing &&
    phone.supports("print") &&
    !!plan.bench?.length &&
    !!published &&
    plan.published === published;
  if (!follow && !print) return null;
  const actions = (
    <>
      {print && <CommandButton phone={phone} action="print" plan={plan} />}
      {follow && <CommandButton phone={phone} action="follow" plan={plan} />}
    </>
  );
  return print && follow ? (
    <div className="phone-trip">{actions}</div>
  ) : (
    actions
  );
}

function CommandButton({
  phone,
  action,
  plan,
}: {
  phone: Phone;
  action: "follow" | "print";
  plan: Plan;
}) {
  const { pending, problem, run } = useCommand(phone);
  const following = phone.status?.following === plan.id;
  const label = followLabel(phone, plan);
  return (
    <>
      <Button
        disabled={!!pending || phone.checkedAt !== phone.snapshot?.at}
        onClick={() =>
          void run(action, {
            plan: plan.id,
            enabled: action === "follow" ? !following : undefined,
          })
        }
      >
        {action === "follow" && label !== "Follow roll call" && (
          <Radio size={16} aria-hidden />
        )}
        {action === "print"
          ? "Bench sheet"
          : following
            ? "Stop following"
            : label}
      </Button>
      {problem && <Notice tone="error">{problem}</Notice>}
    </>
  );
}
