package gt.com.aguapura.presentation.sse;

import gt.com.aguapura.application.events.DashboardUpdateEvent;
import jakarta.annotation.PreDestroy;
import org.springframework.stereotype.Service;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

@Service
public class DashboardSseService {

    private static final long EMITTER_TIMEOUT_MS = 30 * 60 * 1000L;
    private static final long HEARTBEAT_SECONDS = 25L;
    private static final long COALESCE_DELAY_MS = 350L;
    private static final int MAX_SUBSCRIPTIONS_PER_USER = 5;

    private final ObjectMapper mapper;
    private final CopyOnWriteArrayList<ClientSubscription> subscriptions = new CopyOnWriteArrayList<>();
    private final ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "dashboard-sse-dispatcher");
        t.setDaemon(true);
        return t;
    });

    private final Object batchLock = new Object();
    private final Set<String> pendingTypes = new LinkedHashSet<>();
    private final Set<String> pendingScopes = new LinkedHashSet<>();
    private ScheduledFuture<?> pendingFlush;

    public DashboardSseService(ObjectMapper mapper) {
        this.mapper = mapper;
        this.scheduler.scheduleAtFixedRate(this::sendHeartbeats, HEARTBEAT_SECONDS, HEARTBEAT_SECONDS, TimeUnit.SECONDS);
    }

    public SseEmitter subscribe(UUID userId, Set<String> roles) {
        enforcePerUserLimit(userId);
        SseEmitter emitter = new SseEmitter(EMITTER_TIMEOUT_MS);
        ClientSubscription subscription = new ClientSubscription(userId, Set.copyOf(roles), emitter, Instant.now());
        subscriptions.add(subscription);

        emitter.onCompletion(() -> subscriptions.remove(subscription));
        emitter.onTimeout(() -> {
            subscriptions.remove(subscription);
            emitter.complete();
        });
        emitter.onError(ex -> subscriptions.remove(subscription));

        try {
            emitter.send(SseEmitter.event()
                    .id(UUID.randomUUID().toString())
                    .name("connected")
                    .data("{\"status\":\"connected\",\"at\":\"" + Instant.now() + "\"}"));
        } catch (IOException ex) {
            subscriptions.remove(subscription);
            emitter.completeWithError(ex);
        }
        return emitter;
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = true)
    public void onDashboardUpdate(DashboardUpdateEvent event) {
        synchronized (batchLock) {
            pendingTypes.add(event.type());
            pendingScopes.addAll(event.scopes());
            if (pendingFlush == null || pendingFlush.isDone()) {
                pendingFlush = scheduler.schedule(this::flushPendingEvents, COALESCE_DELAY_MS, TimeUnit.MILLISECONDS);
            }
        }
    }

    public int activeConnections() {
        return subscriptions.size();
    }

    private void flushPendingEvents() {
        List<String> types;
        List<String> scopes;
        synchronized (batchLock) {
            if (pendingTypes.isEmpty() && pendingScopes.isEmpty()) {
                return;
            }
            types = new ArrayList<>(pendingTypes);
            scopes = new ArrayList<>(pendingScopes);
            pendingTypes.clear();
            pendingScopes.clear();
            pendingFlush = null;
        }
        if (subscriptions.isEmpty()) {
            return;
        }
        String payload;
        try {
            payload = mapper.writeValueAsString(Map.of(
                    "types", types,
                    "scopes", scopes,
                    "at", Instant.now().toString()
            ));
        } catch (Exception ex) {
            return;
        }
        String eventId = UUID.randomUUID().toString();
        for (ClientSubscription sub : subscriptions) {
            try {
                sub.emitter().send(SseEmitter.event()
                        .id(eventId)
                        .name("dashboard-update")
                        .data(payload));
            } catch (Exception ex) {
                subscriptions.remove(sub);
                try {
                    sub.emitter().complete();
                } catch (Exception ignored) {
                }
            }
        }
    }

    private void sendHeartbeats() {
        if (subscriptions.isEmpty()) {
            return;
        }
        for (ClientSubscription sub : subscriptions) {
            try {
                sub.emitter().send(SseEmitter.event().comment("keepalive"));
            } catch (Exception ex) {
                subscriptions.remove(sub);
                try {
                    sub.emitter().complete();
                } catch (Exception ignored) {
                }
            }
        }
    }

    private void enforcePerUserLimit(UUID userId) {
        List<ClientSubscription> userSubs = subscriptions.stream()
                .filter(sub -> sub.userId().equals(userId))
                .toList();
        if (userSubs.size() >= MAX_SUBSCRIPTIONS_PER_USER) {
            int toRemove = userSubs.size() - MAX_SUBSCRIPTIONS_PER_USER + 1;
            for (int i = 0; i < toRemove; i++) {
                ClientSubscription oldest = userSubs.get(i);
                subscriptions.remove(oldest);
                try {
                    oldest.emitter().complete();
                } catch (Exception ignored) {
                }
            }
        }
    }

    @PreDestroy
    void shutdown() {
        for (ClientSubscription sub : subscriptions) {
            try {
                sub.emitter().complete();
            } catch (Exception ignored) {
            }
        }
        subscriptions.clear();
        scheduler.shutdownNow();
    }

    private record ClientSubscription(UUID userId, Set<String> roles, SseEmitter emitter, Instant connectedAt) {
    }
}
