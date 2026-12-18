import inputs from "../packages/ui/src/inputs.css?raw";
import ui from "../packages/ui/src/styles.css?raw";
import handoff from "./auth-handoff.css?raw";
import app from "./styles.css?raw";

// The Worker serves sign-in and the static pages without the client bundle.
// Preserve the same cascade and root-relative font URLs as index.html.
export default ui + inputs + app + handoff;
