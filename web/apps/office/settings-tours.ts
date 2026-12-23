import { moduleOn } from "../../../src/core/module-registry";
import { ownOf, type PageData } from "../../settings/data";
import { useTourPlan } from "../../tour/context";

/** The tours that walk through the settings, for the parts this server has. */
export function useSettingsTours(
  data: PageData,
  section?: string,
  part?: string,
) {
  const admin =
    data.scope === "manager" &&
    data.access.administrator &&
    data.access.manager &&
    !data.paused;
  useTourPlan(
    "officeAccess",
    !admin
      ? { steps: [] }
      : {
          subject: data.enabledModules.join("/") || "none",
          steps: [
            ...(data.actor.canSwitchModules ? ["settings-modules"] : []),
            "office-server-roles",
            "office-server-channels",
          ],
        },
  );

  const ice = ownOf(data)["ice-times"];
  const area = typeof ice?.area === "string" && ice.area;
  const choices =
    Array.isArray(ice?.followChoices) && ice.followChoices.length > 0;
  const following = Array.isArray(ice?.follow) && ice.follow.length > 0;
  const rinks = [
    "office-ice-area",
    ...(area && choices ? ["office-ice-follow"] : []),
  ];
  const weekly = ["office-ice-schedule", "office-ice-destinations"];
  const index =
    area && following
      ? ["office-ice-posts", ...weekly]
      : ["office-ice-rinks", ...rinks];
  const steps =
    section !== "ice-times"
      ? index
      : part === "posts"
        ? area
          ? weekly
          : ["office-choose-area", "office-ice-area"]
        : [
            ...rinks,
            ...(area && following ? ["office-week-link", ...weekly] : []),
          ];
  useTourPlan(
    "officeIce",
    admin && moduleOn(data, "stick-puck")
      ? { steps, subject: `${area || "none"}:${following}` }
      : { steps: [] },
  );
}
