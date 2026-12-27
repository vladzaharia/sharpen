import { embedded } from "../../../client";
import { useWorkspace } from "../../../workspace";
import { finalLine } from "../next/words";
import { SharePane } from "../share-pane";
import { sharedOf } from "./cards";
import { useFacts } from "./facts";
import { gameUrl, sharedWords } from "./final";
import { useView } from "./view";

/** The pictures of the final. */
export function ShareSheet({ onClose }: { onClose: () => void }) {
  const facts = useFacts();
  const { data } = useView();
  const { guild } = useWorkspace();
  return (
    facts && (
      <SharePane
        facts={facts}
        list={sharedOf(facts)}
        words={sharedWords(finalLine(data.game), {
          unofficial: facts.unofficial,
        })}
        url={gameUrl(new URL(location.href), guild, embedded)}
        posted={data.resultUrl}
        onClose={onClose}
      />
    )
  );
}
