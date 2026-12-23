package here.sharpen.mobile;

import static org.junit.Assert.*;

import android.view.HapticFeedbackConstants;
import org.junit.Test;

public class HapticsTest {
    @Test public void onlyAWellFormedTouchMessageIsOne() {
        assertEquals("time", DeviceMessage.feel("{\"v\":1,\"id\":\"a\",\"action\":\"feel\",\"kind\":\"time\"}"));
        assertNull(DeviceMessage.feel("{\"v\":2,\"id\":\"a\",\"action\":\"feel\",\"kind\":\"time\"}"));
        assertNull(DeviceMessage.feel("{\"v\":1,\"id\":\"a\",\"action\":\"clear\",\"kind\":\"time\"}"));
        assertNull(DeviceMessage.feel("{\"v\":1,\"id\":\"a\",\"action\":\"feel\"}"));
        assertNull(DeviceMessage.feel("feel"));
    }

    @Test public void everyKindHasAnEffectOnOldAndNewPhones() {
        for (String kind : new String[] {"tick", "light", "success", "time", "failure"}) {
            assertTrue(Haptics.effect(kind, 26) >= 0);
            assertTrue(Haptics.effect(kind, 36) >= 0);
        }
        assertEquals(-1, Haptics.effect("buzz", 36));
        assertEquals(HapticFeedbackConstants.CONTEXT_CLICK, Haptics.effect("success", 29));
        assertEquals(HapticFeedbackConstants.CONFIRM, Haptics.effect("success", 30));
    }

    @Test public void callsCloserThanFiftyMillisecondsAreDropped() {
        Haptics haptics = new Haptics();
        assertTrue(haptics.admits(1000));
        assertFalse(haptics.admits(1049));
        assertTrue(haptics.admits(1050));
    }
}
