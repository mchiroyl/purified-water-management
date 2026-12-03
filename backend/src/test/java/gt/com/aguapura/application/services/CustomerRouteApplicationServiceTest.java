package gt.com.aguapura.application.services;

import gt.com.aguapura.application.dto.route.AssignCustomerRouteRequest;
import gt.com.aguapura.application.dto.route.CreateCustomerRequest;
import gt.com.aguapura.application.ports.CustomerRoutePort;
import gt.com.aguapura.domain.exceptions.BusinessException;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class CustomerRouteApplicationServiceTest {
    private final FakeCustomerRoutePort persistence = new FakeCustomerRoutePort();
    private final FakeRouteTrackingPort tracking = new FakeRouteTrackingPort();
    private final CustomerRouteApplicationService service = new CustomerRouteApplicationService(persistence, tracking);

    @Test
    void normalizesCustomerIdentityBeforePersisting() {
        service.createCustomer(new CreateCustomerRequest("MANUAL-999", "  Tienda El Éxito  ", "Ana",
                "+502 5555-0101", "5555 0101", "Frente al parque", "PERMANENT",
                false, BigDecimal.ZERO), UUID.randomUUID());

        assertThat(persistence.createdCustomer.code()).isBlank();
        assertThat(persistence.createdCustomer.normalizedName()).isEqualTo("tienda el exito");
        assertThat(persistence.createdCustomer.normalizedPhone()).isEqualTo("50255550101");
    }

    @Test
    void rejectsPotentialDuplicateWithoutMergingIt() {
        persistence.duplicate = true;
        assertThatThrownBy(() -> service.createCustomer(new CreateCustomerRequest("C-002", "Tienda",
                "", "55550101", "", "Zona 1", "PERMANENT", false, BigDecimal.ZERO), UUID.randomUUID()))
                .isInstanceOf(BusinessException.class)
                .hasMessage("Existe un posible cliente duplicado; revise las coincidencias antes de continuar.");
    }

    @Test
    void delegatesHistoricalCustomerRouteAssignment() {
        UUID customer = UUID.randomUUID();
        UUID route = UUID.randomUUID();
        UUID actor = UUID.randomUUID();
        service.assignCustomerRoute(customer, new AssignCustomerRouteRequest(route, LocalDate.of(2026, 8, 11)), actor);
        assertThat(persistence.assignment).isEqualTo(new CustomerRoutePort.NewCustomerRoute(customer, route,
                LocalDate.of(2026, 8, 11), actor));
    }

    @Test
    void delegatesCustomerDeletion() {
        UUID customer = UUID.randomUUID();
        UUID actor = UUID.randomUUID();
        service.deleteCustomer(customer, actor);
        assertThat(persistence.deletedCustomerId).isEqualTo(customer);
    }

    @Test
    void storesAndRetrievesHousePhoto() {
        UUID actor = UUID.randomUUID();
        var created = service.createCustomer(new CreateCustomerRequest("C-001", "Tienda La Bendicion",
                "Don Juan", "55550101", "", "Calle Real", "PERMANENT", false, BigDecimal.ZERO), actor);
        byte[] photoContent = new byte[]{ (byte)0xff, (byte)0xd8, (byte)0xff, (byte)0xe0, 0, 0, 0, 0 };
        var updated = service.uploadHousePhoto(created.id(), "fachada.jpg", "image/jpeg", photoContent, actor);
        assertThat(updated.id()).isEqualTo(created.id());

        var photo = service.getHousePhoto(created.id());
        assertThat(photo.mediaType()).isEqualTo("image/jpeg");
        assertThat(photo.content()).isEqualTo(photoContent);
    }

    @Test
    void rejectsEmptyOrExcessivePhoto() {
        UUID customerId = UUID.randomUUID();
        UUID actor = UUID.randomUUID();
        assertThatThrownBy(() -> service.uploadHousePhoto(customerId, "fachada.jpg", "image/jpeg", new byte[0], actor))
                .isInstanceOf(BusinessException.class)
                .hasMessage("La fotografía de la fachada debe pesar entre 1 byte y 5 MB.");
    }

    @Test
    void cachesHousePhotoInMemoryServesMetaWithoutByteaAndEvictsOnChange() {
        UUID actor = UUID.randomUUID();
        var created = service.createCustomer(new CreateCustomerRequest("C-099", "Tienda Cache",
                "Luis", "55550199", "", "Calle Cache", "PERMANENT", false, BigDecimal.ZERO), actor);
        byte[] photo1 = new byte[]{(byte) 0xff, (byte) 0xd8, (byte) 0xff, (byte) 0xe0, 1, 2, 3, 4};
        service.uploadHousePhoto(created.id(), "fachada1.jpg", "image/jpeg", photo1, actor);

        // First read loads from persistence; second read & meta check hit RAM cache
        var first = service.getHousePhoto(created.id());
        var second = service.getHousePhoto(created.id());
        var meta = service.findHousePhotoMeta(created.id());

        assertThat(first.content()).isEqualTo(photo1);
        assertThat(second.content()).isEqualTo(photo1);
        assertThat(meta).isPresent();
        assertThat(meta.get().fileId()).isEqualTo(first.fileId());
        assertThat(persistence.findHousePhotoCalls).isEqualTo(1);
        assertThat(persistence.findHousePhotoMetaCalls).isZero();

        // Uploading a new photo evicts the cached entry so the next read fetches the updated image
        byte[] photo2 = new byte[]{(byte) 0xff, (byte) 0xd8, (byte) 0xff, (byte) 0xe0, 9, 8, 7, 6};
        service.uploadHousePhoto(created.id(), "fachada2.jpg", "image/jpeg", photo2, actor);
        var updated = service.getHousePhoto(created.id());
        assertThat(updated.content()).isEqualTo(photo2);
        assertThat(persistence.findHousePhotoCalls).isEqualTo(2);

        // Deleting also evicts cache
        service.deleteHousePhoto(created.id(), actor);
        assertThatThrownBy(() -> service.getHousePhoto(created.id()))
                .isInstanceOf(BusinessException.class);
    }

    private static final class FakeCustomerRoutePort implements CustomerRoutePort {
        private NewCustomer createdCustomer;
        private boolean duplicate;
        private NewCustomerRoute assignment;
        @Override public boolean customerCodeExists(String code) { return false; }
        @Override public boolean hasPotentialDuplicate(String normalizedName, String normalizedPhone, String whatsapp) { return duplicate; }
        private final List<CustomerView> customerList = new ArrayList<>();
        @Override public CustomerView createCustomer(NewCustomer customer) {
            createdCustomer = customer;
            var view = customerView(customer);
            customerList.add(view);
            return view;
        }
        @Override public CustomerView updateCustomer(UUID id, UpdateCustomer customer) {
            return new CustomerView(id, "CLI-000001", customer.name(), customer.contactName(),
                    customer.phone(), customer.whatsapp(), customer.addressReference(), "PERMANENT",
                    customer.status(), customer.creditAllowed(), customer.creditLimit(), BigDecimal.ZERO, null, null,
                    null, null, null, "ACTIVE", java.time.Instant.now());
        }
        private UUID deletedCustomerId;
        @Override public void deleteCustomer(UUID id) { deletedCustomerId = id; }
        @Override public List<CustomerView> findCustomers(Optional<UUID> sellerId) { return customerList; }
        @Override public RouteView assignCustomerRoute(NewCustomerRoute item) { assignment = item; return routeView(item.routeId()); }
        @Override public boolean routeCodeExists(String code) { return false; }
        @Override public RouteView createRoute(NewRoute route) { return null; }
        @Override public RouteView updateRouteIfUnassigned(UUID id, NewRoute route) { return routeView(id); }
        @Override public RouteView setRouteActiveIfUnassigned(UUID id, boolean active) { return routeView(id); }
        @Override public List<RouteView> findRoutes(Optional<UUID> sellerId) { return new ArrayList<>(); }
        @Override public boolean vehicleCodeExists(String code) { return false; }
        @Override public VehicleView createVehicle(NewVehicle vehicle) { return null; }
        @Override public VehicleView updateVehicleIfUnassigned(UUID id, NewVehicle vehicle) { return new VehicleView(id, "VEH-1", vehicle.licensePlate(), vehicle.description(), "ACTIVE", java.time.Instant.now()); }
        @Override public VehicleView setVehicleActiveIfUnassigned(UUID id, boolean active) { return new VehicleView(id, "VEH-1", "", "", "ACTIVE", java.time.Instant.now()); }
        @Override public List<VehicleView> findVehicles() { return new ArrayList<>(); }
        @Override public List<SellerOption> findSellers() { return new ArrayList<>(); }
        @Override public RouteView assignRoute(NewRouteAssignment assignment) { return null; }
        @Override public RouteView unassignRoute(UUID routeId) { return routeView(routeId); }
        @Override public Optional<UUID> findSellerIdByUserId(UUID userId) { return Optional.empty(); }

        private final java.util.Map<UUID, HousePhotoFile> photos = new java.util.HashMap<>();
        private int findHousePhotoCalls;
        private int findHousePhotoMetaCalls;
        @Override public UUID saveHousePhoto(UUID customerId, String originalName, String mediaType, byte[] content, UUID actorId) {
            UUID id = UUID.randomUUID();
            photos.put(customerId, new HousePhotoFile(id, mediaType, content));
            return id;
        }
        @Override public void deleteHousePhoto(UUID customerId, UUID actorId) { photos.remove(customerId); }
        @Override public Optional<HousePhotoFile> findHousePhoto(UUID customerId) {
            findHousePhotoCalls++;
            return Optional.ofNullable(photos.get(customerId));
        }
        @Override public Optional<HousePhotoMeta> findHousePhotoMeta(UUID customerId) {
            findHousePhotoMetaCalls++;
            return Optional.ofNullable(photos.get(customerId)).map(p -> new HousePhotoMeta(p.fileId(), p.sha256()));
        }

        private CustomerView customerView(NewCustomer customer) {
            return new CustomerView(UUID.randomUUID(), customer.code(), customer.name(), customer.contactName(),
                    customer.phone(), customer.whatsapp(), customer.addressReference(), customer.customerType(),
                    "ACTIVE", customer.creditAllowed(), customer.creditLimit(), BigDecimal.ZERO, null, null,
                    null, null, null, "ACTIVE", java.time.Instant.now());
        }
        private RouteView routeView(UUID id) {
            return new RouteView(id, "R-1", "Ruta 1", "", "ACTIVE", null, null, null,
                    null, null, null, 0, null, java.time.Instant.now());
        }
    }

    private static final class FakeRouteTrackingPort implements gt.com.aguapura.application.ports.RouteTrackingPort {
        @Override public void recordStart(UUID routeLoadId, UUID routeId, gt.com.aguapura.application.ports.RouteTrackingPort.GeoLocation point, UUID actorId, UUID deviceId) {}
        @Override public void recordSale(UUID routeLoadId, UUID routeId, UUID saleId, gt.com.aguapura.application.ports.RouteTrackingPort.GeoLocation point, UUID actorId, UUID deviceId) {}
        @Override public void recordNoPurchaseVisit(UUID routeLoadId, UUID routeId, UUID customerId, String visitNote, gt.com.aguapura.application.ports.RouteTrackingPort.GeoLocation point, UUID actorId, UUID deviceId) {}
        @Override public Optional<gt.com.aguapura.application.ports.RouteTrackingPort.SaleLocationView> findSaleLocation(UUID saleId) { return Optional.empty(); }
        @Override public List<gt.com.aguapura.application.ports.RouteTrackingPort.RouteMapPoint> findRouteMap(UUID loadId) { return new ArrayList<>(); }
        @Override public List<gt.com.aguapura.application.ports.RouteTrackingPort.RouteHistoryDay> findRouteHistory(UUID routeId, java.time.Instant from, java.time.Instant to) { return new ArrayList<>(); }
    }
}
