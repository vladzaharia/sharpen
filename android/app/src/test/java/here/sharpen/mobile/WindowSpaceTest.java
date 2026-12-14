package here.sharpen.mobile;

import static org.junit.Assert.*;
import org.junit.Test;

public class WindowSpaceTest {
    private final WindowSpace safe = new WindowSpace(8, 42, 8, 38);

    @Test public void aFlatDisplayUsesAllOfItsSafeContent() {
        assertSame(safe, safe.fit(1080, 2200, null, false, 1));
        assertSame(safe, safe.fit(800, 600, new WindowSpace.Hinge(1024, 1024, true), false, 1));
    }

    @Test public void theWiderPaneWinsWithReadingDirectionForATie() {
        var vertical = new WindowSpace.Hinge(512, 528, true);
        assertEquals(new WindowSpace(8, 42, 528, 38), safe.fit(1040, 1000, vertical, false, 1));
        assertEquals(new WindowSpace(528, 42, 8, 38), safe.fit(1040, 1000, vertical, true, 1));
        assertEquals(new WindowSpace(528, 42, 8, 38), safe.fit(1200, 1000, vertical, false, 1));
    }

    @Test public void tabletopAvoidsTheKeyboardAsWellAsTheHinge() {
        var horizontal = new WindowSpace.Hinge(480, 480, false);
        var keyboard = new WindowSpace(0, 30, 0, 390);
        assertEquals(new WindowSpace(0, 30, 0, 520), keyboard.fit(1080, 1000, horizontal, false, 1));
        assertSame(keyboard, keyboard.fit(1080, 850, horizontal, false, 1));
    }

    @Test public void tabletopKeepsTheEditorAboveTheFoldWhenTheKeyboardOpensAndCloses() {
        var fold = new WindowSpace.Hinge(1038, 1038, false);
        for (int bottom : new int[] {78, 800, 78}) {
            var bars = new WindowSpace(0, 136, 0, bottom);
            assertEquals(new WindowSpace(0, 136, 0, 1038), bars.fit(2152, 2076, fold, false, 2.4375f));
        }
    }

    @Test public void tabletopFallsBackToTheLargerPaneIfThereIsTooLittleSpaceAbove() {
        var high = new WindowSpace.Hinge(192, 202, false);
        assertEquals(new WindowSpace(8, 202, 8, 38), safe.fit(800, 1024, high, true, 1));
        assertEquals(new WindowSpace(8, 42, 8, 168), safe.fit(800, 360, high, true, 1));
        var fold = new WindowSpace.Hinge(682, 682, false);
        assertEquals(new WindowSpace(8, 42, 8, 718), safe.fit(800, 1400, fold, false, 2));
        assertEquals(new WindowSpace(8, 682, 8, 38), safe.fit(800, 1400, fold, false, 3));
    }

    @Test public void insetsCanCoverPartOrAllOfTheHinge() {
        var fold = new WindowSpace.Hinge(480, 520, false);
        var keyboard = new WindowSpace(8, 42, 8, 490);
        var cutout = new WindowSpace(8, 496, 8, 38);
        assertEquals(new WindowSpace(8, 42, 8, 520), keyboard.fit(800, 1000, fold, false, 1));
        assertEquals(new WindowSpace(8, 520, 8, 38), cutout.fit(800, 1000, fold, false, 1));
        assertSame(keyboard, keyboard.fit(800, 970, fold, false, 1));
        assertSame(cutout, cutout.fit(800, 1000, new WindowSpace.Hinge(448, 496, false), false, 1));
        var side = new WindowSpace.Hinge(0, 20, true);
        assertEquals(new WindowSpace(20, 42, 8, 38), safe.fit(800, 1000, side, false, 1));
    }
}
