package here.sharpen.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

/** The same cases as the server's words for a rink. */
public class RinkWordsTest {
    @Test public void aRinkIsSaidInAsFewWordsAsTellItApart() {
        assertEquals("Iceplex, Rink 2", RinkWords.place("Kraken Community Iceplex Rink 2"));
        assertEquals("Sno-King Renton, Small Ice", RinkWords.place("SK Renton Small Ice"));
        assertEquals("Everett, Main", RinkWords.place("Angel of the Winds Arena, Main Rink"));
        assertEquals("Northshore, Rink 2", RinkWords.place("Northshore Rink 2"));
    }

    @Test public void aMoveIsNamedOnlyForARinkOnTheList() {
        assertEquals("Rink 1", RinkWords.moved("Iceplex Rink 1", "Iceplex Rink 2"));
        assertEquals("Rink 2", RinkWords.former("Rink 1", "Iceplex Rink 2"));
        assertEquals("Sno-King Snoqualmie, Rink B", RinkWords.moved("Snoqualmie Rink B", "Iceplex"));
        assertNull(RinkWords.moved("Some person's driveway", "Iceplex"));
        assertNull(RinkWords.moved("KCI", "Iceplex"));
    }
}
