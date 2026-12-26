package here.sharpen.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.app.AlertDialog;
import android.graphics.Bitmap;
import android.widget.TextView;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

/** The question before a workout goes to Health Connect. Its picture stays in the app's files. */
@RunWith(AndroidJUnit4.class)
public class WorkoutQuestionTest {
    @Test public void theWorkoutIsNamedBeforeItIsSaved() throws Exception {
        long start = System.currentTimeMillis() - DeviceMessage.DAY;
        DeviceMessage.Workout log = new DeviceMessage.Workout(
                "ice-1", "hockey", start, start + 1_535_000, List.of(new DeviceMessage.Pause(start + 1000, start + 61_000)));
        List<String> answers = new ArrayList<>();
        AtomicReference<AlertDialog> shown = new AtomicReference<>();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WorkoutHealth> health = new AtomicReference<>();
            // An activity takes its permission results only before it starts.
            scenario.moveToState(Lifecycle.State.CREATED);
            scenario.onActivity(activity -> health.set(new WorkoutHealth(activity)));
            scenario.moveToState(Lifecycle.State.RESUMED);
            scenario.onActivity(activity -> shown.set(health.get().confirm(log, () -> true, answers::add).show()));
            InstrumentationRegistry.getInstrumentation().waitForIdleSync();
            scenario.onActivity(activity -> {
                AlertDialog dialog = shown.get();
                assertEquals("Ice hockey", text(dialog, R.id.workout_kind));
                assertEquals("24:35", text(dialog, R.id.workout_length));
                assertTrue(text(dialog, R.id.workout_day).length() > 5);
                assertTrue(text(dialog, R.id.workout_time).contains(":"));
            });
            picture();
            scenario.onActivity(activity -> shown.get().getButton(AlertDialog.BUTTON_NEGATIVE).performClick());
            InstrumentationRegistry.getInstrumentation().waitForIdleSync();
            assertEquals(List.of("cancelled"), answers);
        }
    }

    private static String text(AlertDialog dialog, int id) {
        return ((TextView) dialog.findViewById(id)).getText().toString();
    }

    private static void picture() throws Exception {
        InstrumentationRegistry.getInstrumentation().getUiAutomation().waitForIdle(500, 5000);
        Bitmap screen = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
        if (screen == null) return;
        File folder = InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir();
        try (FileOutputStream file = new FileOutputStream(new File(folder, "workout-question.png"))) {
            assertTrue(screen.compress(Bitmap.CompressFormat.PNG, 100, file));
        }
    }
}
