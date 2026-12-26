import auth from "./auth.css?raw";
import account from "./auth-account.css?raw";
import handoff from "./auth-handoff.css?raw";
import places from "./code-places.css?raw";
import themes from "./generated/themes.css?raw";
import ui from "./generated/ui.css?raw";
import chooser from "./shell/chooser.css?raw";
import pages from "./static-pages.css?raw";
import app from "./styles.css?raw";

// The Worker serves sign-in and the static pages without the client bundle.
// Preserve the same cascade and root-relative font URLs as index.html.
export default ui +
  themes +
  app +
  pages +
  chooser +
  handoff +
  auth +
  places +
  account;
