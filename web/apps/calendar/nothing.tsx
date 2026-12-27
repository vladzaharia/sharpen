import { ArrowRight, CalendarDays, Compass, Moon } from "lucide-react";
import {
  Action,
  Actions,
  Block,
  Button,
  Foot,
  Poster,
  Stack,
} from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { DetailsPlace } from "../../shell/place";
import { Styles } from "../../shell/styles";
import { Bench } from "./bench";
import { FindIceMain, useFindIce } from "./find-ice";
import styles from "./nothing.css?url";

/** Days without a plan, and the ways on from them. */
export function Nothing({
  days,
  line = "Nothing on",
  low,
  week,
  clear,
  all,
  next,
}: {
  /** The day or days that have nothing. */
  days: string;
  line?: string;
  /** One line, under a month that is the page's picture already. */
  low?: boolean;
  /** Back from one day to all of its week. */
  week?(): void;
  clear?(): void;
  all?(): void;
  next?(): void;
}) {
  const look = useFindIce();
  const back = week ?? clear;
  const backWord = week ? "Whole week" : "Clear filters";
  const place = (
    <span hidden>
      <DetailsPlace />
    </span>
  );
  if (low)
    return (
      <>
        <Styles href={styles} />
        <section
          {...paintProps("steel")}
          className="calendar-nothing"
          aria-label={days}
        >
          <p>
            <b>{days}</b> <span>{line}</span>
          </p>
          <div>
            {back ? (
              <Button variant="primary" onClick={back}>
                {backWord}
              </Button>
            ) : (
              look && (
                <Button variant="primary" onClick={look}>
                  <Compass aria-hidden />
                  Find ice
                </Button>
              )
            )}
            {all && <Button onClick={all}>All events</Button>}
            {/* One way on: beside "Clear filters" the line would break under the bar. */}
            {next && !back && <Button onClick={next}>Next 7 days</Button>}
          </div>
          {place}
        </section>
      </>
    );
  return (
    <>
      <Styles href={styles} />
      <Stack label="Days" open="nothing" onOpen={() => {}}>
        <Block
          id="nothing"
          paint="steel"
          shut={{ name: days }}
          opened={{ sign: <Moon aria-hidden />, name: days }}
        >
          <Poster lines={[line]} cap={0.16} />
          <Foot className="calendar-schedule__foot">
            {back ? (
              <Button variant="primary" size="big" wide onClick={back}>
                {backWord}
              </Button>
            ) : (
              look && <FindIceMain look={look} />
            )}
            <Actions>
              {all && (
                <Action sign={<CalendarDays aria-hidden />} onClick={all}>
                  All events
                </Action>
              )}
              {next && (
                <Action sign={<ArrowRight aria-hidden />} onClick={next}>
                  Next 7 days
                </Action>
              )}
              {place}
            </Actions>
          </Foot>
          <Bench />
        </Block>
      </Stack>
    </>
  );
}
