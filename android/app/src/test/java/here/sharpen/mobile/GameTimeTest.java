package here.sharpen.mobile;

import static org.junit.Assert.*;

import java.time.Instant;
import java.time.ZoneId;
import org.junit.Test;

public class GameTimeTest {
    private boolean offered(String target, String now) {
        return GameTime.nextOccurrence(Instant.parse(target).toEpochMilli(),
                Instant.parse(now).toEpochMilli(), ZoneId.of("America/Los_Angeles"));
    }

    @Test public void clockOnlyGetsTheNextUnambiguousOccurrence() {
        assertTrue(offered("2027-01-09T14:00:00Z", "2027-01-09T05:00:00Z"));
        assertFalse(offered("2027-01-09T14:00:00Z", "2027-01-08T13:00:00Z"));
        assertFalse(offered("2027-01-09T14:00:00Z", "2027-01-09T14:00:00Z"));
        assertFalse(offered("2027-11-07T08:30:00Z", "2027-11-07T06:00:00Z"));
        assertFalse(offered("2027-11-07T09:30:00Z", "2027-11-07T06:00:00Z"));
    }
}
