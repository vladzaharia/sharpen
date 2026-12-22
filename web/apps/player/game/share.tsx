import { finalLine } from "../next/words";
import { SharePane } from "../share-pane";
import { sharedOf } from "./cards";
import { useFacts } from "./facts";
import { useView } from "./view";

/** The pictures of the final. */
export function ShareSheet({ onClose }: { onClose: () => void }) {
  const facts = useFacts();
  const { data } = useView();
  return (
    facts && (
      <SharePane
        facts={facts}
        list={sharedOf(facts)}
        words={finalLine(data.game)}
        url={`${location.origin}${location.pathname}`}
        onClose={onClose}
      />
    )
  );
}
