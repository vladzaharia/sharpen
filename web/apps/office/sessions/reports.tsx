import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { moduleOn } from "../../../../src/core/module-registry";
import { type Dashboard, dashboardQuery } from "../../../client";
import { accessRefused } from "../../../query-client";
import { Place } from "../../../shell/place";
import { Sign } from "../../../shell/sign";
import { Styles } from "../../../shell/styles";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { ExportCsv, ReportBody, useReport } from "../../sharpening/reports";
import css from "../../sharpening/reports.css?url";
import { EmptyPage, FailedRead, LoadingRows } from "../states";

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
      <EmptyPage
        sign={<Sign of="numbers" />}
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
        Sharpening access required
      </EmptyPage>
    </ReportsPlace>
  );
  if (!allowed) return denied;
  // A failed refresh must not leave a private report available for export.
  if (query.error) {
    const retry = () => void query.refetch();
    return (
      <ReportsPlace>
        {accessRefused(query.error) ? (
          <FailedRead what="reports" error={query.error} retry={retry} />
        ) : (
          <FailedRead what="reports" retry={retry} />
        )}
      </ReportsPlace>
    );
  }
  if (query.isPending)
    return (
      <ReportsPlace>
        <LoadingRows what="reports" />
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
