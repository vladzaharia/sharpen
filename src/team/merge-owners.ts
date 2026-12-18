// The owners of every table that follows a merged game register their handler when they load. They are listed here,
// for the server's team module, and not in `league/sync.ts`: the web client imports files that reach the sync, and
// these reach server-only code.
import "./alerts";
import "./availability";
import "./coaching/storage";
import "./duties";
import "./gameday";
import "./nudges";
import "./rink/merge";
import "./sub-asks";
