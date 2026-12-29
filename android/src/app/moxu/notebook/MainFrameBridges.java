package app.moxu.notebook;

import android.webkit.JavascriptInterface;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/** Grants the installed application's top-level document one transient JS proxy per interface. */
public final class MainFrameBridges {
    private final Map<String, Object> modules = new LinkedHashMap<>();
    private final Map<String, Object> tickets = new HashMap<>();

    synchronized void add(String name, Object module) {
        if (!name.matches("Moxu[A-Za-z]{1,32}")) throw new IllegalArgumentException("Invalid interface name");
        modules.put(name, module);
    }

    synchronized String bootstrap(String nonce) {
        tickets.clear();
        StringBuilder script = new StringBuilder("<script nonce=\"").append(nonce)
                .append("\">(function(){if(window!==window.top)return;");
        for (Map.Entry<String, Object> module : modules.entrySet()) {
            String key = UUID.randomUUID().toString();
            tickets.put(key, module.getValue());
            script.append("Object.defineProperty(window,'").append(module.getKey())
                    .append("',{value:window.MoxuBootstrap.acquire('").append(key).append("')});");
        }
        return script.append("document.currentScript.remove()})();</script>").toString();
    }

    @JavascriptInterface public synchronized Object acquire(String ticket) {
        return tickets.remove(ticket);
    }

    synchronized void close() {
        tickets.clear();
        modules.clear();
    }
}
