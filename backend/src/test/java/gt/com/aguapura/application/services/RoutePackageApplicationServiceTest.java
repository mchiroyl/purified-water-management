package gt.com.aguapura.application.services;

import gt.com.aguapura.application.ports.CompanyConfigurationPersistencePort;
import gt.com.aguapura.application.ports.CustomerRoutePort;
import gt.com.aguapura.application.ports.InventoryPort;
import gt.com.aguapura.application.ports.PricingPort;
import gt.com.aguapura.application.ports.ProductCatalogPersistencePort;
import gt.com.aguapura.application.ports.RouteLoadPort;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class RoutePackageApplicationServiceTest {

    @Test
    void buildPackageUsesScopedSqlQueriesAndExcludesInactiveOrExpiredSpecialPrices() {
        var companyConfigPort = mock(CompanyConfigurationPersistencePort.class);
        var customerRoutePort = mock(CustomerRoutePort.class);
        var productPort = mock(ProductCatalogPersistencePort.class);
        var pricingPort = mock(PricingPort.class);
        var routeLoadPort = mock(RouteLoadPort.class);
        var inventoryPort = mock(InventoryPort.class);

        var service = new RoutePackageApplicationService(
                companyConfigPort, customerRoutePort, productPort, pricingPort, routeLoadPort, inventoryPort
        );

        var routeId = UUID.randomUUID();
        var userId = UUID.randomUUID();
        var deviceId = UUID.randomUUID();
        var customerId = UUID.randomUUID();
        var presentationId = UUID.randomUUID();
        var locationId = UUID.randomUUID();

        when(companyConfigPort.find()).thenReturn(Optional.empty());
        when(customerRoutePort.findRouteById(routeId)).thenReturn(Optional.of(new CustomerRoutePort.RouteView(
                routeId, "RUT-000001", "Ruta Norte", "", "ACTIVE",
                userId, "V-01", "Carlos", null, null, null, 1, null, Instant.now()
        )));
        when(routeLoadPort.findLoads(eq(Optional.empty()), any(), any(), eq(false))).thenReturn(List.of());
        when(customerRoutePort.findActiveCustomersByRoute(routeId)).thenReturn(List.of(
                new CustomerRoutePort.CustomerView(
                        customerId, "CLI-001", "Cliente Especial", "Ana", "12345678", "12345678",
                        "Centro", "PERMANENT", "ACTIVE", false, BigDecimal.ZERO, BigDecimal.ZERO,
                        routeId, "RUT-000001", "Ruta Norte", userId, "Carlos", "ACTIVE", Instant.now()
                )
        ));
        when(productPort.findAll()).thenReturn(List.of());
        when(pricingPort.findPriceLists()).thenReturn(List.of());
        when(pricingPort.findActiveSpecialPrices(any())).thenReturn(List.of(
                new PricingPort.SpecialPriceView(
                        UUID.randomUUID(), customerId, "CLI-001", "Cliente Especial",
                        presentationId, "FARDO-22", "FARDO 22 UNIDAD", new BigDecimal("3.00"),
                        Instant.now().minusSeconds(3600), null, "ACTIVE", null, null, null
                ),
                new PricingPort.SpecialPriceView(
                        UUID.randomUUID(), customerId, "CLI-001", "Cliente Especial",
                        presentationId, "FARDO-22", "FARDO 22 UNIDAD", new BigDecimal("2.50"),
                        Instant.now().minusSeconds(7200), Instant.now().minusSeconds(60), "ACTIVE", null, null, null
                )
        ));
        when(routeLoadPort.findActiveRouteLocation(routeId)).thenReturn(Optional.of(locationId));
        when(inventoryPort.findLocationById(locationId)).thenReturn(Optional.of(new InventoryPort.LocationView(
                locationId, "IR-01", "Inventario Ruta Norte", "ROUTE", routeId,
                "RUT-000001", "Ruta Norte", true, Instant.now(), List.of()
        )));

        var pkg = service.buildPackage(routeId, userId, "vendedor", List.of("VENDEDOR"), deviceId);

        assertThat(pkg.customers()).hasSize(1);
        assertThat(pkg.specialPrices()).hasSize(1);
        assertThat(pkg.specialPrices().getFirst().unitPrice()).isEqualTo("3.00");

        // Verificar empuje de filtros a SQL (Ing. Yoel): NO se consultan tablas completas sin filtro
        verify(customerRoutePort).findRouteById(routeId);
        verify(customerRoutePort, never()).findRoutes(any());
        verify(customerRoutePort).findActiveCustomersByRoute(routeId);
        verify(customerRoutePort, never()).findCustomers(any());
        verify(pricingPort).findActiveSpecialPrices(any());
        verify(pricingPort, never()).findSpecialPrices();
        verify(inventoryPort).findLocationById(locationId);
        verify(inventoryPort, never()).findLocations(any());
    }
}
