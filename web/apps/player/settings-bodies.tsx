import { type ComponentProps, lazy, Suspense } from "react";
import { embedded } from "../../client";
import { Pending } from "../../ui";
import { PlanPreferences } from "../device/app-preferences";
import device from "../device/device.css?url";
import { AccountSettings } from "../shell";

const MySignInMethods = lazy(() =>
  import("../home/sign-in").then((module) => ({
    default: module.MySignInMethods,
  })),
);

/** The trips and alarms of this phone, in Stride and in Rally. */
export const TripsBody = (props: ComponentProps<typeof PlanPreferences>) => (
  <div className="app-preferences">
    <link rel="stylesheet" href={device} precedence="trip" />
    <PlanPreferences {...props} />
  </div>
);

export const AccountBody = () => (
  <div className="app-preferences stride-settings__account">
    <link rel="stylesheet" href={device} precedence="trip" />
    <AccountSettings />
    {!embedded && (
      <Suspense fallback={<Pending />}>
        <MySignInMethods />
      </Suspense>
    )}
  </div>
);
