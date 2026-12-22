import { useState } from "react";
import {
  Action,
  ActionLink,
  Actions,
  Block,
  Button,
  Poster,
  Stack,
} from "../../packages/ui/src";
import type { RinkGuideId } from "../../src/core/rink-guides";
import { useFrame } from "../shell/frame";
import { Touches } from "../shell/side";
import { useTop } from "../shell/stage";
import { Styles } from "../shell/styles";
import styles from "./guide.css?url";
import { RinkList } from "./list";
import { RinkSign } from "./plan/signs";

/** A rink there is no guide for. The maps still know the way. */
export function NoGuide({
  rink,
  onAll,
}: {
  rink: string;
  /** Opens one rink, or all of them. */
  onAll: (id?: RinkGuideId) => void;
}) {
  useTop("trouble");
  const wide = useFrame().pane !== null;
  const [wanted, want] = useState("");
  const list = <RinkList wanted={wanted} want={want} onOpen={onAll} />;
  const maps = new URL("https://www.google.com/maps/search/?api=1");
  maps.searchParams.set("query", rink);
  return (
    <div className="rinks-guide rinks-guide--missing">
      <Styles href={styles} />
      <Stack label={rink || "Rink guide"} open="missing" onOpen={() => {}}>
        <Block
          id="missing"
          paint="trouble"
          pinned
          shut={{ sign: <RinkSign name="pin" />, name: rink || "Rink guide" }}
        >
          <div className="rinks-guide__goto">
            <Poster
              as="h1"
              lines={
                rink ? ["No guide", "for this rink"] : ["Rink", "not found"]
              }
              cap={0.24}
              width={1}
            />
          </div>
          <div className="rinks-guide__bare" aria-hidden="true" />
          {rink ? (
            <>
              <ActionLink
                variant="primary"
                size="big"
                href={maps.href}
                target="_blank"
                rel="noopener noreferrer"
              >
                Find in Maps
              </ActionLink>
              <Actions>
                <Action sign={<RinkSign name="map" />} onClick={() => onAll()}>
                  All rinks
                </Action>
              </Actions>
            </>
          ) : (
            <Button variant="primary" size="big" onClick={() => onAll()}>
              All rinks
            </Button>
          )}
        </Block>
      </Stack>
      {wide ? (
        <Touches of="rinks" title="All rinks">
          {list}
        </Touches>
      ) : (
        <div className="rinks-all__page">{list}</div>
      )}
    </div>
  );
}
