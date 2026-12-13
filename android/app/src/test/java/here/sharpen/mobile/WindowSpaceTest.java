package here.sharpen.mobile;

import static org.junit.Assert.*;
import org.junit.Test;

public class WindowSpaceTest {
    private final WindowSpace safe = new WindowSpace(8, 42, 8, 38);

    @Test public void aFlatDisplayUsesAllOfItsSafeContent() {
        assertSame(safe, safe.fit(1080, 2200, null, false));
        assertSame(safe, safe.fit(800, 600, new WindowSpace.Hinge(1024, 1024, true), false));
    }

    @Test public void theWiderPaneWinsWithReadingDirectionForATie() {
        var vertical = new WindowSpace.Hinge(512, 528, true);
        assertEquals(new WindowSpace(8, 42, 528, 38), safe.fit(1040, 1000, vertical, false));
        assertEquals(new WindowSpace(528, 42, 8, 38), safe.fit(1040, 1000, vertical, true));
        assertEquals(new WindowSpace(528, 42, 8, 38), safe.fit(1200, 1000, vertical, false));
    }

    @Test public void tabletopAvoidsTheKeyboardAsWellAsTheHinge() {
        var horizontal = new WindowSpace.Hinge(480, 480, false);
        var keyboard = new WindowSpace(0, 30, 0, 390);
        assertEquals(new WindowSpace(0, 30, 0, 520), keyboard.fit(1080, 1000, horizontal, false));
        assertSame(keyboard, keyboard.fit(1080, 850, horizontal, false));
    }
}
