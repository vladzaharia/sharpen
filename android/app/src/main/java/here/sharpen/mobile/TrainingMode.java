package here.sharpen.mobile;

import here.sharpen.mobile.DeviceMessage.Training;
import java.util.List;

/** Each Training widget can follow a different part of a member's practice plan. */
enum TrainingMode {
    NEXT("next", R.string.widget_auto),
    ICE("ice", R.string.widget_ice_plan),
    FAVORITE("favorite", R.string.widget_favorite),
    WORKOUT("workout", R.string.widget_workout);

    final String key;
    final int label;

    TrainingMode(String key, int label) {
        this.key = key;
        this.label = label;
    }

    static TrainingMode read(String key) {
        for (TrainingMode mode : values()) if (mode.key.equals(key)) return mode;
        return NEXT;
    }

    private int priority(Training team) {
        boolean active = team.plus() && team.away() != null;
        return switch (this) {
            case NEXT -> active ? 3 : team.ice() != null ? 2 : team.favorite() != null ? 1 : 0;
            case ICE -> team.ice() != null ? 1 : 0;
            case FAVORITE -> team.favorite() != null ? 1 : 0;
            case WORKOUT -> active ? 2 : team.plus() ? 1 : 0;
        };
    }

    boolean offered(List<Training> teams, String filter) {
        if (this != WORKOUT) return true;
        Training chosen = choose(teams, filter);
        return chosen != null && chosen.plus();
    }

    Training choose(List<Training> teams, String filter) {
        Training chosen = null;
        for (Training team : teams) {
            if (!filter.isEmpty() && !filter.equals(team.teamId())) continue;
            if (chosen == null || priority(team) > priority(chosen)) chosen = team;
        }
        return chosen;
    }
}
