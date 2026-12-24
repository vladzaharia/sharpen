import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Empty } from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { moduleOn } from "../../../../src/core/module-registry";
import { type Dashboard, dashboardQuery } from "../../../client";
import { QueryFailure } from "../../../dashboard";
import { accessRefused } from "../../../query-client";
import { Place } from "../../../shell/place";
import { Sign } from "../../../shell/sign";
import { Styles } from "../../../shell/styles";
import { Failure } from "../../../ui";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { ExportCsv, ReportBody, useReport } from "../../sharpening/reports";
import css from "../../sharpening/reports.css?url";
import waiting from "./reports-waiting.css?url";

/** Reports brings its own head, also while it is read, refused or out of reach. */
function ReportsPlace({
  action = <ExportCsv disabled />,
  children,
}: {
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Place
      id="/sessions?reports"
      title="Reports"
      paint="snow"
      low
      wide
      sign={<Sign of="numbers" />}
      action={action}
    >
      <Styles href={css} />
      <Styles href={waiting} />
      {children}
    </Place>
  );
}

export function Reports() {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  const office = useLocation({
    select: (location) => location.pathname === "/sessions",
  });
  const allowed = scope.operator && moduleOn(scope, "sharpening");
  const query = useQuery({
    ...dashboardQuery(scope.guild),
    enabled: allowed,
    refetchOnWindowFocus: "always",
  });
  const denied = (
    <ReportsPlace action={null}>
      <Empty
        action={
          office &&
          scope.scheduler && (
            <Link
              className={buttonClass({ variant: "secondary" })}
              to="/sessions"
              search={scopedSearch(search, scope.guild)}
            >
              Sessions
            </Link>
          )
        }
      >
        Sharpening access required.
      </Empty>
    </ReportsPlace>
  );
  if (!allowed) return denied;
  // A failed refresh must not leave a private report available for export.
  if (query.error) {
    const retry = () => void query.refetch();
    return (
      <ReportsPlace>
        {accessRefused(query.error) ? (
          <QueryFailure error={query.error} retry={retry} />
        ) : (
          <Failure error={new Error("Couldn’t load reports")} retry={retry} />
        )}
      </ReportsPlace>
    );
  }
  if (query.isPending)
    return (
      <ReportsPlace>
        <div className="office-reports-waiting" role="status" aria-busy="true">
          <span className="sr-only">Loading reports</span>
          {[78, 57, 90, 66, 75, 54].map((width) => (
            <span key={width} style={{ ["--part" as string]: `${width}%` }} />
          ))}
        </div>
      </ReportsPlace>
    );
  return query.data.schedulingOnly || !moduleOn(query.data, "sharpening") ? (
    denied
  ) : (
    <Counted data={query.data} />
  );
}

function Counted({ data }: { data: Dashboard }) {
  const report = useReport(data, true);
  return (
    <ReportsPlace
      action={<ExportCsv onClick={report.save} disabled={report.empty} />}
    >
      <ReportBody data={data} quiet />
    </ReportsPlace>
  );
}
