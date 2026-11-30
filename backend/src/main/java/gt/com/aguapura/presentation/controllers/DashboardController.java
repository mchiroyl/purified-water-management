package gt.com.aguapura.presentation.controllers;

import gt.com.aguapura.application.dto.dashboard.DashboardResponse;
import gt.com.aguapura.application.dto.dashboard.DashboardSummaryResponse;
import gt.com.aguapura.application.services.DashboardApplicationService;
import gt.com.aguapura.presentation.sse.DashboardSseService;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.MediaType;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.time.LocalDate;
import java.util.LinkedHashSet;
import java.util.UUID;

@RestController
@RequestMapping("/api/dashboard")
public class DashboardController {
    private final DashboardApplicationService service;
    private final DashboardSseService sseService;

    @Autowired
    public DashboardController(DashboardApplicationService service,
                               @Autowired(required = false) DashboardSseService sseService) {
        this.service = service;
        this.sseService = sseService;
    }

    public DashboardController(DashboardApplicationService service) {
        this(service, null);
    }

    @GetMapping(value = "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    @PreAuthorize("hasAnyRole('ADMINISTRADOR','SUPERVISOR','BODEGA')")
    public SseEmitter stream(@AuthenticationPrincipal Jwt jwt, HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-cache, no-transform");
        response.setHeader("X-Accel-Buffering", "no");
        var roles = jwt.getClaimAsStringList("roles");
        return sseService.subscribe(
                UUID.fromString(jwt.getClaimAsString("userId")),
                roles == null ? java.util.Set.of() : new LinkedHashSet<>(roles));
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('ADMINISTRADOR','SUPERVISOR','BODEGA','VENDEDOR')")
    public DashboardResponse get(@AuthenticationPrincipal Jwt jwt) {
        var roles = jwt.getClaimAsStringList("roles");
        boolean sellerOnly = roles.contains("VENDEDOR") && roles.stream().noneMatch(role ->
                role.equals("ADMINISTRADOR") || role.equals("SUPERVISOR") || role.equals("BODEGA"));
        return service.get(UUID.fromString(jwt.getClaimAsString("userId")), sellerOnly);
    }

    @GetMapping("/summary")
    @PreAuthorize("hasAnyRole('ADMINISTRADOR','SUPERVISOR','BODEGA','VENDEDOR')")
    public DashboardSummaryResponse getSummary(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        var roles = jwt.getClaimAsStringList("roles");
        boolean sellerOnly = roles.contains("VENDEDOR") && roles.stream().noneMatch(role ->
                role.equals("ADMINISTRADOR") || role.equals("SUPERVISOR") || role.equals("BODEGA"));
        return service.getSummary(UUID.fromString(jwt.getClaimAsString("userId")), sellerOnly, from, to);
    }
}
