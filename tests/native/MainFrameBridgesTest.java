package app.moxu.notebook;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Executed on the host JVM with the Android SDK annotation on the compile classpath. */
public final class MainFrameBridgesTest {
    private static String ticket(String script) {
        Matcher m = Pattern.compile("MoxuBootstrap\\.acquire\\('([a-f0-9-]{36})'\\)").matcher(script);
        if (!m.find()) throw new AssertionError("missing bootstrap");
        return m.group(1);
    }
    public static void main(String[] args) {
        MainFrameBridges gate = new MainFrameBridges();
        Object module = new Object();
        gate.add("MoxuAndroid", module);
        String initial = ticket(gate.bootstrap("test"));
        if (gate.acquire("unknown") != null || gate.acquire(initial) != module || gate.acquire(initial) != null)
            throw new AssertionError("Unexpected bridge capability");
        String previous = ticket(gate.bootstrap("second"));
        String current = ticket(gate.bootstrap("third"));
        if (previous.equals(current) || gate.acquire(previous) != null) throw new AssertionError("Stale page");
        gate.close();
        if (gate.acquire(current) != null) throw new AssertionError("Closed activity issued a capability");
        System.out.println("Main-frame issuance, consume-once, reload and teardown passed");
    }
}
