// Keep release copy with the build that uses it. Include one observable result
// for each task, and never ask a tester to make a change to someone else's team.
export function whatToTest(app, version, code) {
  const instructions = {
    Stride: `Plan the trip to the rink

1. Open Calendar → Phone. Choose a game and adjust Travel and changing. Check that packing, departure and arrival give you enough time to dress. The game should still start at puck drop.
2. Try Save once or turn on updates for a spare calendar. Enable alerts. After a move, reopen Stride. Check the alert shows the new time and rink first. One game should move and personal events should stay put.
3. Turn on private calendar checks. Try In on a game whose drive home overlaps an appointment. Check that the warning hides the appointment’s title. Tap Cancel and check your reply stayed the same.
4. Open an upcoming game while connected, then reopen Stride in airplane mode. Check the rink, jersey and duties. Reconnect before replying.
5. Try Pack my bag from Shortcuts. If a duty changes hands, check the right player gets the new reminder. Add a widget and check that signing out clears the game.`,
    Rally: `Take a team from the schedule to the bench

1. In Calendar → Phone, enable alerts and updates for a spare calendar. Move a practice game and reopen Rally. Check the new time and rink appear first in the alert. Only one calendar entry should move.
2. On a practice team, set the dressed-by time. Compare a goalie’s and a skater’s trip in Stride. Both should be dressed on time. Only edit a real team if you mean to send the change.
3. Open a game with a published lineup. Preview the bench sheet. Check player numbers and goalies against the published lines, including when a newer draft exists.
4. Choose Follow roll call. On a practice team, mark a goalie absent and correct it. Check that the Lock Screen shows the updated counts without player names.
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
• Check public ice against your full round trip as a skater or a goalie. For early ice, confirm a wake-up in Clock and adjust it there if the game moves.

## Rally

• Set when the team should be dressed. The target moves with the game.
• Follow saved roll call counts and print or save the published bench sheet.

## Both apps

Open Calendar → Phone to choose a calendar and alerts. Save one event or keep a calendar updated. After a move, the alert shows the new time and rink first. Expand it to compare with the old plan. Open the app before you leave to refresh the trip and save the game for offline use. Android now uses a dedicated sign-in tab on supported browsers.

[Download the apps or add the F-Droid repository](https://vladzaharia.github.io/sharpen/)

Build ${code}`;
}
