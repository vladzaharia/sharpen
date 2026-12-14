import styles from "./calendar.css?url";

/** Load with the route. Waiting until the team or view arrives suspends
 * the visible header and drops keyboard focus. */
export function CalendarStyles() {
  return <link rel="stylesheet" href={styles} precedence="calendar" />;
}
