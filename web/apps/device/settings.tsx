import { ArrowLeft } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import { driveKey, type Preferences } from "../../../src/mobile/planner";
import {
  Button,
  Empty,
  Failure,
  IconButton,
  Notice,
  Pending,
  type Sheet,
  toast,
} from "../../ui";
import { usePageDefaults } from "../../use-page-search";
import { PageSheet } from "../page-actions";
import { failureText } from "./bridge";
import type { Phone } from "./context";
import styles from "./device.css?url";
import { Drive } from "./drive";
import { Tags } from "./kit";
import { menu, type PreferencePage, useCommand } from "./phone";
import { PhoneOptions } from "./phone-options";
import { canEstimate, namedPlan, savedDrive, upcoming } from "./plans";
import { usePreference } from "./preference";
import { Filters, TravelForm } from "./preferences";
import { PlanPicker } from "./timeline";
import { useChangedWords } from "./trip-changed";
import { keptName } from "./trip-names";
import { changedLine } from "./trip-words";
import { Trips } from "./trips";

export default function PhoneSettings({
  Layer,
  phone,
  chosen,
  initial,
  close,
}: {
  Layer: typeof Sheet;
  phone: Phone;
  chosen?: string;
  initial: PreferencePage;
  close: () => void;
}) {
  const { snapshot, agenda, settings, status } = phone;
  const detail = usePreference();
  const { trip: selected = chosen } = detail;
  const subpage = detail.value?.split(".")[1];
  const page =
    (subpage === "times" && initial === "trips") ||
    (subpage === "drive" && initial === "trips") ||
    (subpage === "filters" &&
      initial === "calendar" &&
      phone.supports("calendar"))
      ? subpage
      : initial;
  const command = useCommand(phone);
  const { pending, problem, setProblem } = command;
  const optionPage =
    page === "calendar" || page === "alerts" || page === "device";
  const formId = useId();
  const body = useRef<HTMLDivElement>(null);
  const previous = useRef(initial);
  useLayoutEffect(() => {
    if (page === previous.current) return;
    previous.current = page;
    const sheet = body.current?.closest(".phone-sheet");
    const title = sheet?.querySelector<HTMLElement>(".layer-heading h2");
    if (!sheet || !title) return;
    sheet.scrollTop = 0;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }, [page]);

  const move = (to: PreferencePage) => {
    setProblem("");
    if (to === initial) detail.back(initial);
    else detail.open(`${initial}.${to}`);
  };
  const loaded = !!snapshot && !!agenda;
  const ahead = snapshot ? upcoming(snapshot, phone.supports("gameDay")) : [];
  const options = ahead.filter(
    (p) => page !== "drive" || canEstimate(p, snapshot?.at ?? 0),
  );
  // A plan with no drive left to time is still there: only a gone one changed.
  const { lost, missed, plan } = namedPlan(ahead, options, selected);
  const said = useChangedWords(
    lost ? selected : undefined,
    lost ? snapshot?.plans.find((p) => p.id === selected) : undefined,
    agenda,
    snapshot?.at ?? 0,
  );
  const changed = lost ? said : undefined;
  const was = lost ? keptName(agenda?.scope ?? "", selected) : undefined;
  usePageDefaults({
    trip:
      !detail.beside &&
      loaded &&
      !phone.failed &&
      (initial === "trips" || initial === "schedule" || initial === "drive")
        ? plan?.id
        : undefined,
  });
  const blocked =
    !!pending ||
    phone.failed ||
    !loaded ||
    (phone.native && phone.checkedAt !== snapshot.at);
  const save = (value: Preferences) => {
    if (!phone.save(value)) {
      setProblem("Couldn’t save on this device.");
      return false;
    }
    setProblem("");
    if (page === "times" || page === "filters" || page === "drive") {
      if (page !== initial) move(initial);
      else if (page !== "drive") close();
      toast(
        page === "times"
          ? "Travel times saved."
          : page === "filters"
            ? "Calendar choices saved."
            : plan && savedDrive(value, plan)
              ? "Drive time saved for this trip."
              : "Usual drive time restored.",
        "neutral",
      );
    }
    return true;
  };
  const saveLabel =
    page === "times"
      ? "Save times"
      : page === "filters" && loaded && !phone.failed
        ? "Save calendar choices"
        : undefined;
  return (
    <PageSheet
      as={Layer}
      title={menu[page]}
      titleContent={
        page !== initial && (
          <div className="sheet-back-title">
            <IconButton
              label={`Back to ${menu[initial]}`}
              variant="quiet"
              disabled={!!pending}
              onClick={() => move(initial)}
            >
              <ArrowLeft size={18} aria-hidden />
            </IconButton>
            <span className="display" aria-hidden>
              {menu[page]}
            </span>
          </div>
        )
      }
      onClose={close}
      busy={!!pending}
      className="phone-sheet"
      footer={
        !phone.unavailable &&
        saveLabel && (
          <Button form={formId} type="submit" variant="primary">
            {saveLabel}
          </Button>
        )
      }
    >
      <link rel="stylesheet" href={styles} precedence="trip" />
      <div className="trip-stack" key={page} ref={body}>
        {page === "kit" ? (
          <Tags />
        ) : phone.unavailable ? (
          <Empty>{phone.unavailable}</Empty>
        ) : page === "times" ? (
          <TravelForm
            settings={settings}
            formId={formId}
            save={save}
            agenda={agenda}
            plan={initial === "trips" ? plan : undefined}
          />
        ) : !loaded && phone.loading ? (
          <Pending />
        ) : !loaded || phone.failed ? (
          <Failure
            error={
              new Error(
                initial === "trips" || initial === "drive"
                  ? "Couldn’t refresh trips."
                  : "Couldn’t refresh schedule.",
              )
            }
            retry={phone.refresh}
          />
        ) : page === "filters" ? (
          <Filters
            settings={settings}
            agenda={agenda}
            formId={formId}
            save={save}
          />
        ) : (
          <>
            {status && !status.ok && !problem && (
              <Failure
                error={
                  new Error(
                    failureText(status.error) || "Couldn’t refresh plans.",
                  )
                }
                retry={phone.refresh}
              />
            )}
            {snapshot.incomplete?.length &&
            (page === "trips" || page === "schedule" || page === "drive") ? (
              <Notice tone="warning">Some plans couldn’t be refreshed.</Notice>
            ) : null}
            {page === "trips" || page === "schedule" || page === "drive" ? (
              <>
                {(changed || missed || (lost && options.length > 0)) && (
                  <Empty>
                    {changed
                      ? changedLine(changed)
                      : missed
                        ? "No drive left to time for this trip."
                        : `${was ? `${was} changed` : "That plan changed"}. Choose another.`}
                  </Empty>
                )}
                {options.length > 0 ? (
                  <>
                    <PlanPicker
                      label={page === "schedule" ? "Team schedule" : undefined}
                      options={options}
                      plan={plan}
                      disabled={!!pending}
                      select={(id) => {
                        detail.open(detail.value ?? initial, { trip: id });
                        setProblem("");
                      }}
                    />
                  </>
                ) : changed || missed ? null : (
                  <Empty>
                    {page === "drive"
                      ? "No upcoming trips with a rink."
                      : "No upcoming plans."}
                  </Empty>
                )}
                {page === "drive" ? (
                  plan && (
                    <Drive
                      key={
                        driveKey(plan) +
                        JSON.stringify(savedDrive(settings, plan))
                      }
                      plan={plan}
                      agenda={agenda}
                      phone={phone}
                      blocked={blocked}
                      save={save}
                      command={command}
                    />
                  )
                ) : (
                  <Trips
                    phone={phone}
                    plan={plan}
                    agenda={agenda}
                    snapshot={snapshot}
                    blocked={blocked}
                    command={command}
                    travel={() => move("times")}
                    estimate={() => move("drive")}
                  />
                )}
              </>
            ) : page === "ice" ? null : (
              <PhoneOptions
                phone={phone}
                agenda={agenda}
                plan={plan}
                page={page}
                command={command}
                blocked={blocked}
                save={save}
                filters={() => move("filters")}
              />
            )}
          </>
        )}
        {problem && (!optionPage || !command.failedAction) && (
          <Notice tone="error">{problem}</Notice>
        )}
      </div>
    </PageSheet>
  );
}
