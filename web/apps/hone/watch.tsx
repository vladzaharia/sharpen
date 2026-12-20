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
  const enabled = !!(phone?.native && phone.supports("training") && self);
  const member = enabled
    ? deviceKey("training", staff, data.guildId, data.team, self?.id)
    : undefined;
  const request = phone?.request;
  const plus = data.plus && data.hone;
  const [sending, set] = useState(false);
  // The watch's Finish action authorizes one import. Leave the receipt on the
  // phone until the current member's ledger has accepted the whole selection.
  const latest = useRef({ busy, send });
  useEffect(() => {
    latest.current = { busy, send };
  }, [busy, send]);
  useEffect(() => {
    if (!member || !request) return;
    const binding = { member, plus };
    let closed = false,
      reading = false;
    async function refresh() {
      if (
        !request ||
        closed ||
        reading ||
        latest.current.busy ||
        document.hidden
      )
        return;
      reading = true;
      try {
        const { result, ok } = await request("training", { training: binding });
        if (!ok || !result || closed || latest.current.busy) return;
        if (result.recipe.kind === "strength" && !plus) return;
        if (await latest.current.send({ op: "watch", result })) {
          if (closed) return;
          const acknowledged = await request("training", {
            training: { ...binding, acknowledge: result.id },
          });
          if (!closed && acknowledged.ok)
            toast("Watch workout logged", "success");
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
  }, [member, request, plus]);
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
}: {
  create: (number?: string) => WatchOffer;
  disabled?: boolean;
}) {
  const wrist = useContext(Wrist);
  if (!wrist) return null;
  return (
    <Button
      className="hp-wrist"
      disabled={disabled || wrist.busy}
      onClick={() => void wrist.send(create(wrist.number))}
    >
      <Watch size={17} aria-hidden />
      Send to Apple Watch
    </Button>
  );
}
