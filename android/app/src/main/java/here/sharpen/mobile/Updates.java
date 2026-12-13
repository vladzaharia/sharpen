package here.sharpen.mobile;

import java.net.URI;

/** Managed builds have no update client. */
interface Updates {
    void foreground();
    boolean request(URI link);
    void close();
}
