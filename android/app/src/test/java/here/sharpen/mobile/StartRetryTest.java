package here.sharpen.mobile;

import static org.junit.Assert.*;

import org.junit.Test;

public class StartRetryTest {
    @Test public void onlyTheFirstFailedStartIsTriedAgain() {
        StartRetry retry = new StartRetry();
        assertTrue(retry.take());
        assertFalse(retry.take());
        StartRetry started = new StartRetry();
        started.finish();
        assertFalse(started.take());
    }
}
