package here.sharpen.mobile;

import android.content.Context;
import here.sharpen.mobile.DeviceMessage.Plan;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/** Shared labels for the private game card and the next-game widget. */
final class GameLabels {
    // Match lockerRoomName in src/copy.ts. Keep free-form rink instructions intact.
    private static final Pattern ROOM = Pattern.compile("(?i)^(?:lr|locker\\s*room)\\s*[-#:.]?\\s*(\\d{1,2}|[a-z])$");

    private GameLabels() {}

    static String jersey(Context context, String value) {
        String jersey = value.trim();
        if (jersey.equalsIgnoreCase("dark")) return context.getString(R.string.dark_jersey);
        if (jersey.equalsIgnoreCase("light")) return context.getString(R.string.light_jersey);
        if (jersey.isEmpty() || jersey.matches("(?i).*\\bjersey\\b.*")) return jersey;
        return context.getString(R.string.game_jersey, jersey);
    }

    static String room(Context context, String value) {
        String room = value.trim();
        var match = ROOM.matcher(room);
        if (match.matches()) room = match.group(1).toUpperCase(Locale.ROOT);
        else if (!room.matches("\\d+")) return room;
        return context.getString(R.string.game_room, room);
    }

    static String duties(Context context, List<String> duties) {
        if (duties.isEmpty()) return "";
        return context.getResources().getQuantityString(R.plurals.game_duties, duties.size(),
                String.join(", ", duties));
    }

    static boolean hasPack(Plan plan) {
        return BuildConfig.PRODUCT.equals("stride") && plan.pack() > 0;
    }
}
