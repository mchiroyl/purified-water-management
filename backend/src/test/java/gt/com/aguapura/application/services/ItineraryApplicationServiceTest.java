package gt.com.aguapura.application.services;

import gt.com.aguapura.application.dto.itinerary.DailyItineraryRunResponse;
import gt.com.aguapura.application.dto.itinerary.PublishDailyItineraryRequest;
import gt.com.aguapura.application.ports.CustomerRoutePort;
import gt.com.aguapura.application.ports.ItineraryPort;
import gt.com.aguapura.application.ports.RouteLoadPort;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ItineraryApplicationServiceTest {

    @Test
    void publishDailyItineraryLoadsRouteCustomersOnceInsteadOfPerStop() {
        var persistence = mock(ItineraryPort.class);
        var customerRoutePort = mock(CustomerRoutePort.class);
        var routeLoadPort = mock(RouteLoadPort.class);
        var audit = mock(AuditApplicationService.class);

        var service = new ItineraryApplicationService(persistence, customerRoutePort, routeLoadPort, audit);

        var routeId = UUID.randomUUID();
        var loadId = UUID.randomUUID();
        var templateId = UUID.randomUUID();
        var sellerId = UUID.randomUUID();
        var actorId = UUID.randomUUID();
        var deviceId = UUID.randomUUID();
        var c1 = UUID.randomUUID();
        var c2 = UUID.randomUUID();

        when(routeLoadPort.findLoad(loadId)).thenReturn(new RouteLoadPort.LoadView(
                loadId, 1L, routeId, "R-01", "Ruta Norte",
                UUID.randomUUID(), "BOD", "Bodega", UUID.randomUUID(), "IR", "Inv",
                LocalDate.now(), "", "STARTED", actorId, "admin", Instant.now(),
                actorId, "admin", deviceId, Instant.now(), actorId, "vendedor",
                deviceId, Instant.now(), "INITIAL", actorId, "vendedor", deviceId, Instant.now(),
                List.of(), List.of()
        ));
        when(persistence.findTemplateById(templateId)).thenReturn(Optional.of(new ItineraryPort.RoutePlanTemplateView(
                templateId, routeId, "R-01", "Ruta Norte", "Base", "",
                BigDecimal.ONE, BigDecimal.ONE, "Planta", 1, "ACTIVE", Instant.now(),
                List.of(
                        new ItineraryPort.RoutePlanTemplateStopView(UUID.randomUUID(), c1, "C1", "Cliente 1", "Dir 1", BigDecimal.ONE, BigDecimal.ONE, 1, ""),
                        new ItineraryPort.RoutePlanTemplateStopView(UUID.randomUUID(), c2, "C2", "Cliente 2", "Dir 2", BigDecimal.ONE, BigDecimal.ONE, 2, "")
                )
        )));
        when(customerRoutePort.findRouteById(routeId)).thenReturn(Optional.of(new CustomerRoutePort.RouteView(
                routeId, "R-01", "Ruta Norte", "", "ACTIVE", sellerId, "S-01", "Juan",
                null, null, null, 2, null, Instant.now()
        )));
        when(customerRoutePort.findActiveCustomersByRoute(routeId)).thenReturn(List.of(
                new CustomerRoutePort.CustomerView(c1, "C1", "Cliente 1", "", "", "", "Dir 1", "PERMANENT", "ACTIVE", false, BigDecimal.ZERO, BigDecimal.ZERO, routeId, "R-01", "Ruta Norte", sellerId, "Juan", "ACTIVE", Instant.now()),
                new CustomerRoutePort.CustomerView(c2, "C2", "Cliente 2", "", "", "", "Dir 2", "PERMANENT", "ACTIVE", false, BigDecimal.ZERO, BigDecimal.ZERO, routeId, "R-01", "Ruta Norte", sellerId, "Juan", "ACTIVE", Instant.now())
        ));
        when(persistence.findItineraryByRouteLoadId(loadId)).thenReturn(Optional.empty());
        when(persistence.publishDailyItinerary(any(), anyList())).thenReturn(new ItineraryPort.DailyItineraryRunView(
                UUID.randomUUID(), routeId, "R-01", "Ruta Norte", loadId, 1L, templateId, LocalDate.now(),
                sellerId, "Juan", null, null, BigDecimal.ONE, BigDecimal.ONE, "Planta", null, "PUBLISHED",
                2, 0, 0, Instant.now(), null, null, List.of()
        ));

        DailyItineraryRunResponse response = service.publishDailyItinerary(
                routeId, new PublishDailyItineraryRequest(loadId, templateId), actorId, deviceId
        );

        assertThat(response.totalPlannedStops()).isEqualTo(2);
        verify(customerRoutePort, times(1)).findRouteById(routeId);
        verify(customerRoutePort, times(1)).findActiveCustomersByRoute(routeId);
        verify(customerRoutePort, never()).findCustomers(any());
        verify(customerRoutePort, never()).findRoutes(any());
    }
}
