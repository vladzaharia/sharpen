import { Link } from "@tanstack/react-router";
import { TrendingUp } from "lucide-react";
import { useState } from "react";
import type { Paint } from "../../../packages/ui/src/paint";
import { MY_PROFILE, MY_SEASON } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { playerPaths } from "../../../src/core/player-paths";
import { useTop } from "../../shell/stage";
import { useWorkspace } from "../../workspace";
import { PlayerPage } from "./app";
import { MeField } from "./me-field";
import { MyProfile } from "./profile-sheet";
import { clubSearch } from "./shared";

export function MePage() {
  const scope = useWorkspace();
  const { guild } = scope;
  const [paint, setPaint] = useState<Paint>();
  useTop(paint ?? null);
  return (
    <PlayerPage title={MY_PROFILE} kind="bare" paint={paint}>
      <MeField
        paint={paint}
        head={<b aria-hidden>{MY_PROFILE}</b>}
        action={
          // Without the team module there is no season to go to.
          moduleOn(scope, "team") && (
            <Link to={playerPaths.profile} search={clubSearch(guild)}>
              <TrendingUp aria-hidden />
              {MY_SEASON}
            </Link>
          )
        }
      >
        <MyProfile onPaint={setPaint} season />
      </MeField>
    </PlayerPage>
  );
}
