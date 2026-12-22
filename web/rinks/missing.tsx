import {
  Action,
  ActionLink,
  Actions,
  Block,
  Button,
  Poster,
  Stack,
} from "../../packages/ui/src";
import { Styles } from "../shell/styles";
import styles from "./guide.css?url";
import { RinkSign } from "./plan/signs";

/** A rink there is no guide for. The maps still know the way. */
export function NoGuide({ rink, onAll }: { rink: string; onAll: () => void }) {
  const maps = new URL("https://www.google.com/maps/search/?api=1");
  maps.searchParams.set("query", rink);
  return (
    <div className="rink-guide rink-guide--missing">
      <Styles href={styles} />
      <Stack label={rink || "Rink guide"} open="missing" onOpen={() => {}}>
        <Block
          id="missing"
          paint="trouble"
          pinned
          shut={{ sign: <RinkSign name="pin" />, name: rink || "Rink guide" }}
        >
          <div className="rink-guide__goto">
            <Poster
              as="h1"
              lines={
                rink ? ["No guide", "for this rink"] : ["Rink", "not found"]
              }
              cap={0.12}
              width={0.9}
            />
          </div>
          {rink ? (
            <>
              <ActionLink
                variant="ink"
                size="big"
                href={maps.href}
                target="_blank"
                rel="noopener noreferrer"
              >
                Find in Maps
              </ActionLink>
              <Actions>
                <Action sign={<RinkSign name="map" />} onClick={onAll}>
                  All rinks
                </Action>
              </Actions>
            </>
          ) : (
            <Button variant="ink" size="big" onClick={onAll}>
              All rinks
            </Button>
          )}
        </Block>
      </Stack>
    </div>
  );
}
