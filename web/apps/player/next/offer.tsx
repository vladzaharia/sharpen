import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  CalendarClock,
  Check,
  Clock3,
  Hash,
  IceSkate,
  Ticket,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  Action,
  Actions,
  Button,
  ConfirmDialog,
  Facts,
  Foot,
  Poster,
  toast,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { NO_THANKS } from "../../../../src/copy";
import { HOLLOW_CATALOG } from "../../../../src/hollows";
import { playerPaths } from "../../../routes";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { Touches } from "../../../shell/side";
import { useWorkspace } from "../../../workspace";
import { sharpeningQuery } from "../api";
import { clock, clubSearch, plural, ReserveLayer, useWrite } from "../shared";
import { type Home, type JobOf, type Look, useHome } from "./context";
import { ComingUp, LastGame } from "./night";
import { ACTION, Face, inAction, LaterAction, myPaint } from "./parts";
import { useNeedsSignal } from "./signal";
import { dayInWords, dayWord } from "./words";

export function offerLook(
  { offer, ended }: JobOf<"offer">,
  { now, data, me }: Home,
): Look {
  const zone = data.timeZone;
  const game = data.hero?.game;
  const sign = <IceSkate aria-hidden />;
  return {
    paint: ended === "expired" ? "steel" : game ? myPaint(game, me) : "snow",
    dress: ended !== "expired" && !game,
    shut: {
      sign,
      name:
        ended === "reserved"
          ? "Skates, reserved"
          : ended
            ? "Offer ended"
            : "Sharpen before the game?",
      fact: `${dayWord(offer.startsAt, now, zone)} ${clock(offer.startsAt, zone)}`,
    },
    opened: {
      sign,
      name: offer.description || "Sharpening",
      fact: (
        <Face
          at={offer.startsAt}
          zone={zone}
          word={dayWord(offer.startsAt, now, zone)}
        />
      ),
    },
  };
}

/** Reserving opens the hollow first. Only its answer reserves. */
export function OfferBody({ job, turn }: { job: JobOf<"offer">; turn: Turn }) {
  const { data, now, keep, ahead } = useHome();
  const { guild } = useWorkspace();
  const { offer, ended, slot } = job;
  const zone = data.timeZone;
  const [open, setOpen] = useState<"reserve" | "cancel" | null>(null);
  const read = useQuery({
    ...sharpeningQuery(guild),
    enabled: open === "reserve",
  });
  const { isBusy, write, reload } = useWrite();
  const noSignal = useNeedsSignal("Reserving needs a signal");
  const over = !ended && offer.expiresAt <= now;
  useEffect(() => {
    if (over) keep(job.id, { ...job, ended: "expired" });
  }, [over, keep, job]);
  const failed =
    open === "reserve" && read.isError && !read.data && !read.isFetching;
  useEffect(() => {
    if (!failed) return;
    toast("Couldn’t load sharpening times.", "error", `offer-${job.id}`);
    setOpen(null);
  }, [failed, job.id]);
  const search = clubSearch(guild);
  const times = (
    <Link className={ACTION} to={playerPaths.sharpening} search={search}>
      {inAction(<CalendarClock aria-hidden />, "Other times")}
    </Link>
  );
  const done = (
    <Action sign={<Check aria-hidden />} onClick={() => keep(job.id, null)}>
      Got it
    </Action>
  );
  const at = slot?.at ?? offer.startsAt;
  const decline = `decline:${offer.sessionId}`;
  return (
    <>
      <Poster
        lede={
          ended === "reserved"
            ? `See you ${dayInWords(at, now, zone)}`
            : `${ended ? "Ended" : "Offer ends"} ${clock(offer.expiresAt, zone)}`
        }
        lines={
          ended === "reserved"
            ? slot?.slot
              ? [`Slot ${slot.slot}`, "is yours"]
              : ["Slot", "reserved"]
            : ended
              ? ["Offer", "ended"]
              : ["Sharpen", "first?"]
        }
        cap={0.2}
      />
      <Facts
        items={[
          ...(ended === "reserved" && slot?.slot
            ? [{ icon: Hash, text: `Slot ${slot.slot}` }]
            : []),
          { icon: Clock3, text: clock(at, zone) },
          ...(offer.hollow ? [{ icon: IceSkate, text: offer.hollow }] : []),
          ...(ended === "reserved"
            ? []
            : [{ icon: Ticket, text: `${plural(offer.free, "slot")} left` }]),
        ]}
      />
      <Foot className="stride-next__foot">
        {ended === "reserved" ? (
          <Link
            className={buttonClass({
              variant: "primary",
              size: "big",
              wide: true,
            })}
            to={playerPaths.sharpening}
            search={search}
          >
            My skates
          </Link>
        ) : ended ? (
          <Button
            variant="primary"
            size="big"
            wide
            onClick={() => keep(job.id, null)}
          >
            <Check aria-hidden />
            Got it
          </Button>
        ) : (
          <Button
            variant="primary"
            size="big"
            wide
            blocked={noSignal}
            disabled={open === "reserve" && read.isPending}
            onClick={() => {
              if (read.isError) void read.refetch();
              setOpen("reserve");
            }}
          >
            Reserve slot
          </Button>
        )}
        <Actions>
          {!ended && (
            <>
              <Action
                sign={<X aria-hidden />}
                blocked={noSignal}
                disabled={isBusy(decline)}
                onClick={async () => {
                  const said = await write(
                    decline,
                    "offer-decline",
                    { sessionId: offer.sessionId },
                    { waitForRead: true },
                  );
                  if (said.ok) said.notify("Skipped this one.");
                  else void reload();
                }}
              >
                {NO_THANKS}
              </Action>
              <LaterAction {...turn} />
            </>
          )}
          {ended === "reserved" && done}
          {ended === "reserved" && slot?.slot != null && (
            <Action
              sign={<X aria-hidden />}
              blocked={noSignal}
              onClick={() => setOpen("cancel")}
            >
              Cancel slot
            </Action>
          )}
          {ended !== "reserved" && times}
          <DetailsPlace />
        </Actions>
      </Foot>
      <Touches of="offer" title="Coming up" paint="snow">
        <ComingUp rows={ahead} />
        <LastGame />
      </Touches>
      {open === "reserve" && read.data && (
        <ReserveLayer
          target={{ sessionId: offer.sessionId, startsAt: offer.startsAt }}
          available={HOLLOW_CATALOG.filter(({ id }) =>
            read.data.hollows.some((one) => one.id === id && one.available),
          )}
          saved={
            offer.hollowId ?? read.data.saved?.id ?? read.data.current?.id ?? ""
          }
          onSkates={read.data.current?.id ?? null}
          timeZone={read.data.timeZone}
          onReserved={(slot) =>
            keep(job.id, { ...job, ended: "reserved", slot })
          }
          onClose={() => setOpen(null)}
        />
      )}
      {open === "cancel" && (
        <ConfirmDialog
          title="Cancel your slot?"
          confirm="Cancel slot"
          cancel="Keep slot"
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            setOpen(null);
            const said = await write(
              `cancel:${offer.sessionId}`,
              "cancel-reservation",
              { sessionId: offer.sessionId, slot: slot?.slot ?? undefined },
              { waitForRead: true },
            );
            if (!said.ok) return;
            keep(job.id, null);
            said.notify("Slot cancelled.");
          }}
        >
          <p>
            Slot {slot?.slot}, {dayWord(at, now, zone)}, {clock(at, zone)}.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
