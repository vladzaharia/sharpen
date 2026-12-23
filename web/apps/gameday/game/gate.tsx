import { ApiError } from "../../../client";
import { Styles } from "../../../shell/styles";
import { useTell } from "../../frame";
import { FailedGate, GateName, LoadingGate, MissingGate } from "../day/gate";
import dayStyles from "../day.css?url";

/** What stands in for a game that is not there: on its way, unknown, or refused. */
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
        ) : error instanceof ApiError && error.status === 404 ? (
          <MissingGate />
        ) : (
          <FailedGate error={error} online={online} retry={retry} />
        )}
      </GateName>
    </div>
  );
}
