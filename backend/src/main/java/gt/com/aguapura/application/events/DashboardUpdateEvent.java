package gt.com.aguapura.application.events;

import java.time.Instant;
import java.util.Set;

public record DashboardUpdateEvent(String type, Instant occurredAt, Set<String> scopes) {
    public static DashboardUpdateEvent of(String type, String... scopes) {
        return new DashboardUpdateEvent(type, Instant.now(), Set.of(scopes));
    }
}
