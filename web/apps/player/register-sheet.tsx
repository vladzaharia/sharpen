import type { PlayerMe } from "./api";
import { RegisterTask } from "./registration";

/** Registering, from a page that only offers it. */
export function RegisterDialog(props: { me: PlayerMe; onClose: () => void }) {
  return <RegisterTask {...props} />;
}
