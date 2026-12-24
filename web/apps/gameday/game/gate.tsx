import { Styles } from "../../../shell/styles";
import { useTell } from "../../frame";
import { FailedGate, GateName, LoadingGate } from "../day/gate";
import dayStyles from "../day.css?url";

/** What stands in for a game that is not there yet: on its way, or refused. */
export function GameGate({
  name,
  error,
  online,
  retry,
}: {
  name: string;
  error: Error | null;
  online: boolean;
  retry: () => void;
}) {
  // Whose game it is is not known yet, so the header names nobody until it is.
  useTell({ teamLoading: !error });
  return (
    <div className="rally-day">
      <Styles href={dayStyles} />
      <GateName value={name}>
        {!error ? (
          <LoadingGate />
        ) : (
          <FailedGate error={error} online={online} retry={retry} />
        )}
      </GateName>
    </div>
  );
}
