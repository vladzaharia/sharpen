import { OrgChart } from "@sharpen/ui";

export default function StaffChart() {
  return (
    <OrgChart
      label="Club staff"
      items={[
        {
          value: "coach",
          label: "Jo Li · Head coach",
          children: [
            {
              value: "ice",
              label: "Cam Fox · Defence",
              children: [{ value: "goal", label: "Ria Chan · Goalies" }],
            },
            { value: "bench", label: "Ana Lam · Forwards" },
          ],
        },
      ]}
    />
  );
}
