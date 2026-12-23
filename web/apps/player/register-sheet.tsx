import { useState } from "react";
import type { PlayerMe } from "./api";
import { ProfileSheet } from "./profile-sheet";
import { RegisterTask } from "./registration";

/** Registering, or for somebody who is already registered, My profile. */
export function RegisterDialog({
  me,
  onClose,
}: {
  me: PlayerMe;
  onClose: () => void;
}) {
  const [fresh] = useState(() => !me.registered);
  return fresh ? (
    <RegisterTask me={me} onClose={onClose} />
  ) : (
    <ProfileSheet onClose={onClose} />
  );
}
