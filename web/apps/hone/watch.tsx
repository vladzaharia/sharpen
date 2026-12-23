import { Watch } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button, toast } from "../../../packages/ui/src";
import { deviceKey } from "../../../src/mobile/model";
import type { WatchChange, WatchOffer } from "../../../src/training/watch";
import { usePhone } from "../device/phone-state";
import type { HubData } from "./data";

type SendPlan = {
  busy: boolean;
  number?: string;
  send: (offer: WatchOffer) => Promise<void>;
};
const Wrist = createContext<SendPlan | null>(null);

type Props = {
  data: HubData;
  staff: boolean;
  send: (change: WatchChange) => Promise<boolean>;
  busy: boolean;
  children: ReactNode;
};
export function WatchTraining({ data, staff, send, busy, children }: Props) {
  const phone = usePhone();
  const self = data.practice.self;
  const enabled = !!(
    !staff &&
    phone?.native &&
    phone.supports("training") &&
    self
  );
  const member = enabled
    ? deviceKey("training", staff, data.guildId, data.team, self?.id)
    : undefined;
  const request = phone?.request;
  const plus = data.plus && data.hone;
  const [sending, set] = useState(false);
  // The watch's Finish action authorizes one import. Leave the receipt on the
  // phone until the current member's ledger has accepted the whole selection.
  const [next, queue] = useState<{
    member: string;
    id: string;
    logged: number;
  }>();
  const latest = useRef({ busy, send, request });
  useEffect(() => {
    latest.current = { busy, send, request };
  }, [busy, send, request]);
  useEffect(() => {
    if (!member) return;
    const binding = { member, plus };
    let closed = false,
      reading = false;
    async function refresh() {
      // A widget refresh can replace the phone callback while saving.
      // It must not interrupt acknowledgement or replay this same finish.
      const read = latest.current.request;
      if (!read || closed || reading || latest.current.busy || document.hidden)
        return;
      reading = true;
      try {
        const { result, ok } = await read("training", { training: binding });
        if (!ok || !result || closed || latest.current.busy) return;
        if (result.recipe.kind === "strength" && !plus) return;
        if (await latest.current.send({ op: "watch", result })) {
          if (closed) return;
          const acknowledged = await read("training", {
            training: { ...binding, acknowledge: result.id },
          });
          if (closed || !acknowledged.ok) return;
          const count =
            next?.member === binding.member && next.id === result.id
              ? next.logged + 1
              : 1;
          const following = acknowledged.result;
          if (following && following.id !== result.id && count < 8) {
            // Start the next receipt on a fresh render with the new revision.
            queue({ member: binding.member, id: following.id, logged: count });
          } else {
            toast(
              count === 1
                ? "Watch workout logged"
                : `${count} watch workouts logged`,
              "success",
            );
          }
        }
      } finally {
        reading = false;
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("sharpenworkout", refresh);
    return () => {
      closed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("sharpenworkout", refresh);
    };
  }, [member, plus, next]);
  const value: SendPlan | null =
    member && request
      ? {
          busy: busy || sending,
          number: self?.number,
          async send(offer) {
            set(true);
            try {
              const reply = await request("training", {
                training: { member, plus, offer },
              });
              if (reply.ok) toast("Sent to Apple Watch", "success");
              else if (reply.error !== "cancelled")
                toast(
                  reply.error === "unavailable"
                    ? "Open the app on Apple Watch."
                    : "Couldn’t send to Apple Watch.",
                  "error",
                );
            } finally {
              set(false);
            }
          },
        }
      : null;
  return <Wrist.Provider value={value}>{children}</Wrist.Provider>;
}
export function ToWatch({
  create,
  disabled,
  big,
}: {
  create: (number?: string) => WatchOffer;
  disabled?: boolean;
  /** Beside a big start, it is as tall. */
  big?: boolean;
}) {
  const wrist = useContext(Wrist);
  if (!wrist) return null;
  return (
    <Button
      className="hp-wrist"
      size={big ? "big" : undefined}
      wide={big}
      disabled={disabled || wrist.busy}
      onClick={() => void wrist.send(create(wrist.number))}
    >
      <Watch size={17} aria-hidden />
      Send to Apple Watch
    </Button>
  );
}
