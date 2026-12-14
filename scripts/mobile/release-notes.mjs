// Keep release copy with the build that uses it. Include one observable result
// for each task, and never ask a tester to make a change to someone else's team.
export function whatToTest(app, version, code) {
  const instructions = {
    Stride: `Plan the trip to the rink

1. Open Calendar → Phone. Choose a game and adjust Travel and changing. Check that packing, departure and arrival give you enough time to dress. The game should still start at puck drop.
2. Choose Save once for a single event, or turn on calendar updates with a spare calendar. If a game moves, look for one updated entry. Check that your own events stay untouched.
3. Turn on private calendar checks. Open a game that overlaps an appointment. The warning should appear without showing the appointment’s title.
4. Open an upcoming game while connected, then reopen Stride in airplane mode. Check the rink, jersey and duties. Reconnect before replying.
5. Try Pack my bag from Shortcuts, or add the Stride widget. Sign out and check that your game disappears.`,
    Rally: `Take a team from the schedule to the bench

1. In Calendar → Phone, choose a game. Use a spare calendar to test updates. After a schedule change, check that one entry moves and puck drop stays correct.
2. On a practice team, set the dressed-by time and check the trip in Stride as a player. Skip changes on a real team unless you mean to send them.
3. Open a game with a published lineup. Preview the bench sheet. Check player numbers and goalies against the published lines, including when a newer draft exists.
4. Follow roll call for a game in progress. Compare the counts with saved attendance. Check that player names stay off the Lock Screen.
5. Open a game while connected, then reopen Rally in airplane mode. Reconnect before editing the lineup or attendance.`,
  };
  if (!Object.hasOwn(instructions, app))
    throw new Error("Unknown TestFlight product");
  return `${app} ${version} (${code})

${instructions[app]}

If something goes wrong, send TestFlight feedback with your device, iOS version, the step and what you expected. Hide player names, private events and sign-in details in screenshots.`;
}

export function androidNotes(code) {
  return `## Stride

• Plan when to pack, leave and get dressed, with separate times for goalies and skaters.
• Check for calendar conflicts privately, tell captains how late you can sub and keep a skate log for each pair.
• Open the bag checklist or rink details from the launcher. Review a reminder before sending your answer.

## Rally

• Set when the team should be dressed. The target moves with the game.
• Follow saved roll call counts and print or save the published bench sheet.

## Both apps

Open Calendar → Phone to choose a calendar and alerts. Save one event or keep a calendar updated. Open a game before leaving for the rink to keep details on hand without reception. Android now uses a dedicated sign-in tab on supported browsers.

[Download the apps or add the F-Droid repository](https://vladzaharia.github.io/sharpen/)

Build ${code}`;
}
