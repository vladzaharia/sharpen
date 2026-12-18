import { MapPin } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { gameKey, type Plan } from "../../../src/mobile/model";
import { checkRange, clashes } from "../../../src/mobile/planner";
import { Button, Notice, Pending, Sheet } from "../../ui";
import { type Feature, failureText, type Reply } from "./bridge";
import { type Phone, usePhone } from "./context";

export const PhoneSettings = lazy(() => import("./settings"));

export const menu = {
  trips: "Upcoming trips",
  times: "Travel times",
  ice: "Find ice",
  calendar: "Calendar sync",
  filters: "Calendar choices",
  alerts: "Notifications",
  device: "Phone features",
  kit: "Bag and rink tags",
};
export type PreferencePage = keyof typeof menu;

export function useCommand(phone: Phone) {
  const [pending, setPending] = useState<Feature>();
  const lock = useRef(false);
  const [problem, setProblem] = useState("");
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
        setProblem(failureText(response.error));
        if (response.error === "stale") phone.refresh();
      }
      return response;
    } finally {
      setPending(undefined);
      lock.current = false;
    }
  }
  return { pending, problem, setProblem, run };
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

export function PhoneButton({
  gameId,
  startsAt,
}: {
  gameId: string;
  startsAt?: number;
}) {
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  if (!phone?.native) return null;
  const plan = phone.snapshot?.plans.find((p) => p.id === gameKey(gameId));
  if (
    !plan ||
    plan.cancelled ||
    (startsAt !== undefined && plan.start !== startsAt * 1000)
  )
    return null;
  return (
    <>
      {plan && phone.agenda?.app === "player" && (
        <PrivateClash phone={phone} plan={plan} />
      )}
      <Button
        onClick={() => {
          phone.refresh();
          setOpen(true);
        }}
      >
        <MapPin size={16} aria-hidden /> Trip
      </Button>
      {open && (
        <Suspense
          fallback={
            <Sheet title="Trip" onClose={() => setOpen(false)}>
              <Pending />
            </Sheet>
          }
        >
          <PhoneSettings
            phone={phone}
            initial="trips"
            chosen={plan.id}
            close={() => setOpen(false)}
          />
        </Suspense>
      )}
    </>
  );
}

export function MatchAction({
  gameId,
  action,
  published,
}: {
  gameId: string;
  action: "follow" | "print";
  published?: number;
}) {
  const phone = usePhone();
  const plan = phone?.snapshot?.plans.find((p) => p.id === gameKey(gameId));
  if (
    !phone?.native ||
    !phone.supports(action) ||
    !plan ||
    plan.cancelled ||
    phone.failed
  )
    return null;
  if (
    action === "print" &&
    (!plan.bench?.length || !published || plan.published !== published)
  )
    return null;
  if (action === "follow" && !plan.roll?.active) return null;
  return <CommandButton phone={phone} action={action} plan={plan} />;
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
        {action === "print"
          ? "Bench sheet"
          : following
            ? "Stop following"
            : "Follow roll call"}
      </Button>
      {problem && <Notice tone="error">{problem}</Notice>}
    </>
  );
}
