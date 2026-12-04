package gt.com.aguapura.application.ports;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface CustomerRoutePort {
    boolean customerCodeExists(String code);
    boolean hasPotentialDuplicate(String normalizedName, String normalizedPhone, String normalizedWhatsapp);
    CustomerView createCustomer(NewCustomer customer);
    CustomerView updateCustomer(UUID id, UpdateCustomer customer);
    void deleteCustomer(UUID id);
    List<CustomerView> findCustomers(Optional<UUID> sellerId);
    default List<CustomerView> findActiveCustomersByRoute(UUID routeId) {
        return findCustomers(Optional.empty()).stream()
                .filter(c -> routeId.equals(c.routeId()) && !"INACTIVE".equalsIgnoreCase(c.status()))
                .toList();
    }
    default Optional<CustomerView> findCustomerById(UUID id) {
        return findCustomers(Optional.empty()).stream().filter(c -> c.id().equals(id)).findFirst();
    }
    RouteView assignCustomerRoute(NewCustomerRoute assignment);
    boolean routeCodeExists(String code);
    RouteView createRoute(NewRoute route);
    RouteView updateRouteIfUnassigned(UUID id, NewRoute route);
    RouteView setRouteActiveIfUnassigned(UUID id, boolean active);
    List<RouteView> findRoutes(Optional<UUID> sellerId);
    default Optional<RouteView> findRouteById(UUID routeId) {
        return findRoutes(Optional.empty()).stream().filter(r -> r.id().equals(routeId)).findFirst();
    }
    boolean vehicleCodeExists(String code);
    VehicleView createVehicle(NewVehicle vehicle);
    VehicleView updateVehicleIfUnassigned(UUID id, NewVehicle vehicle);
    VehicleView setVehicleActiveIfUnassigned(UUID id, boolean active);
    List<VehicleView> findVehicles();
    List<SellerOption> findSellers();
    RouteView assignRoute(NewRouteAssignment assignment);
    RouteView unassignRoute(UUID routeId);
    Optional<UUID> findSellerIdByUserId(UUID userId);
    UUID saveHousePhoto(UUID customerId, String originalName, String mediaType, byte[] content, UUID actorId);
    void deleteHousePhoto(UUID customerId, UUID actorId);
    Optional<HousePhotoFile> findHousePhoto(UUID customerId);

    default Optional<HousePhotoMeta> findHousePhotoMeta(UUID customerId) {
        return findHousePhoto(customerId).map(p -> new HousePhotoMeta(p.fileId(), p.sha256()));
    }

    record HousePhotoMeta(UUID fileId, String sha256) {}

    record HousePhotoFile(UUID fileId, String mediaType, byte[] content, String sha256) {
        public HousePhotoFile(UUID fileId, String mediaType, byte[] content) {
            this(fileId, mediaType, content, fileId != null ? fileId.toString() : "");
        }
    }

    record NewCustomer(String code, String name, String normalizedName, String contactName, String phone,
                       String normalizedPhone, String whatsapp, String normalizedWhatsapp,
                       String addressReference, String customerType, boolean creditAllowed,
                       BigDecimal creditLimit, UUID createdBy) {}
    record UpdateCustomer(String name, String normalizedName, String contactName, String phone,
                          String normalizedPhone, String whatsapp, String normalizedWhatsapp,
                          String addressReference, boolean creditAllowed, BigDecimal creditLimit,
                          String status, String customerType) {
        public UpdateCustomer(String name, String normalizedName, String contactName, String phone,
                              String normalizedPhone, String whatsapp, String normalizedWhatsapp,
                              String addressReference, boolean creditAllowed, BigDecimal creditLimit,
                              String status) {
            this(name, normalizedName, contactName, phone, normalizedPhone, whatsapp, normalizedWhatsapp,
                    addressReference, creditAllowed, creditLimit, status, null);
        }
    }
    record CustomerView(UUID id, String code, String name, String contactName, String phone, String whatsapp,
                        String addressReference, String customerType, String status, boolean creditAllowed,
                        BigDecimal creditLimit, BigDecimal currentBalance, UUID routeId, String routeCode,
                        String routeName, UUID sellerId, String sellerName, String registrationState,
                        Instant createdAt, BigDecimal confirmedLatitude, BigDecimal confirmedLongitude,
                        UUID housePhotoFileId) {
        public CustomerView(UUID id, String code, String name, String contactName, String phone, String whatsapp,
                            String addressReference, String customerType, String status, boolean creditAllowed,
                            BigDecimal creditLimit, BigDecimal currentBalance, UUID routeId, String routeCode,
                            String routeName, UUID sellerId, String sellerName, String registrationState,
                            Instant createdAt, BigDecimal confirmedLatitude, BigDecimal confirmedLongitude) {
            this(id, code, name, contactName, phone, whatsapp, addressReference, customerType, status,
                    creditAllowed, creditLimit, currentBalance, routeId, routeCode, routeName, sellerId,
                    sellerName, registrationState, createdAt, confirmedLatitude, confirmedLongitude, null);
        }

        public CustomerView(UUID id, String code, String name, String contactName, String phone, String whatsapp,
                            String addressReference, String customerType, String status, boolean creditAllowed,
                            BigDecimal creditLimit, BigDecimal currentBalance, UUID routeId, String routeCode,
                            String routeName, UUID sellerId, String sellerName, String registrationState,
                            Instant createdAt) {
            this(id, code, name, contactName, phone, whatsapp, addressReference, customerType, status,
                    creditAllowed, creditLimit, currentBalance, routeId, routeCode, routeName, sellerId,
                    sellerName, registrationState, createdAt, null, null, null);
        }
    }
    record NewRoute(String code, String name, String description) {}
    record RouteView(UUID id, String code, String name, String description, String status,
                     UUID sellerId, String sellerCode, String sellerName, UUID vehicleId,
                     String vehicleCode, String licensePlate, long customerCount, LocalDate assignmentValidFrom,
                     Instant createdAt) {}
    record NewVehicle(String code, String licensePlate, String description) {}
    record VehicleView(UUID id, String code, String licensePlate, String description, String status, Instant createdAt) {}
    record SellerOption(UUID id, String code, String displayName, String status) {}
    record NewRouteAssignment(UUID routeId, UUID sellerId, UUID vehicleId, LocalDate validFrom, UUID assignedBy) {}
    record NewCustomerRoute(UUID customerId, UUID routeId, LocalDate validFrom, UUID assignedBy) {}
}
