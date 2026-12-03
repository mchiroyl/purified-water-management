package gt.com.aguapura.application.services;

import gt.com.aguapura.application.dto.route.*;
import gt.com.aguapura.application.ports.CustomerRoutePort;
import gt.com.aguapura.domain.customers.CustomerIdentityNormalizer;
import gt.com.aguapura.domain.exceptions.BusinessException;
import gt.com.aguapura.domain.exceptions.ErrorCategory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

@Service
public class CustomerRouteApplicationService {
    private static final int HOUSE_PHOTO_CACHE_MAX_ENTRIES = 120;
    private final CustomerRoutePort persistence;
    private final gt.com.aguapura.application.ports.RouteTrackingPort tracking;
    private final Map<UUID, CustomerRoutePort.HousePhotoFile> housePhotoCache =
            Collections.synchronizedMap(new LinkedHashMap<>(128, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<UUID, CustomerRoutePort.HousePhotoFile> eldest) {
                    return size() > HOUSE_PHOTO_CACHE_MAX_ENTRIES;
                }
            });

    public CustomerRouteApplicationService(CustomerRoutePort persistence, gt.com.aguapura.application.ports.RouteTrackingPort tracking) {
        this.persistence = persistence;
        this.tracking = tracking;
    }

    @Transactional
    public CustomerResponse createCustomer(CreateCustomerRequest request, UUID actorId) {
        String normalizedName = CustomerIdentityNormalizer.name(request.name());
        String normalizedPhone = CustomerIdentityNormalizer.phone(request.phone());
        String normalizedWhatsapp = CustomerIdentityNormalizer.phone(request.whatsapp());
        if (persistence.hasPotentialDuplicate(normalizedName, normalizedPhone, normalizedWhatsapp)) {
            throw conflict("POTENTIAL_CUSTOMER_DUPLICATE",
                    "Existe un posible cliente duplicado; revise las coincidencias antes de continuar.");
        }
        String type = request.customerType().trim().toUpperCase(Locale.ROOT);
        if (!Set.of("PERMANENT", "PROVISIONAL").contains(type)) {
            throw validation("INVALID_CUSTOMER_TYPE", "El tipo de cliente no es válido.");
        }
        boolean creditAllowed = request.creditAllowed() && "PERMANENT".equals(type);
        BigDecimal limit = creditAllowed ? request.creditLimit() : BigDecimal.ZERO;
        var created = persistence.createCustomer(new CustomerRoutePort.NewCustomer("", request.name().trim(),
                normalizedName, CustomerIdentityNormalizer.safe(request.contactName()),
                CustomerIdentityNormalizer.safe(request.phone()), normalizedPhone,
                CustomerIdentityNormalizer.safe(request.whatsapp()), normalizedWhatsapp,
                request.addressReference().trim(), type,
                creditAllowed, limit, actorId));
        return customer(created);
    }

    @Transactional
    public CustomerResponse updateCustomer(UUID id, UpdateCustomerRequest request, UUID actorId) {
        String normalizedName = CustomerIdentityNormalizer.name(request.name());
        String normalizedPhone = CustomerIdentityNormalizer.phone(request.phone());
        String normalizedWhatsapp = CustomerIdentityNormalizer.phone(request.whatsapp());
        boolean creditAllowed = request.creditAllowed();
        BigDecimal limit = creditAllowed ? request.creditLimit() : BigDecimal.ZERO;
        String status = (request.status() != null && !request.status().isBlank())
                ? request.status().toUpperCase(Locale.ROOT) : "ACTIVE";
        String customerType = (request.customerType() != null && !request.customerType().isBlank())
                ? request.customerType().toUpperCase(Locale.ROOT) : null;
        var updated = persistence.updateCustomer(id, new CustomerRoutePort.UpdateCustomer(
                request.name().trim(),
                normalizedName,
                CustomerIdentityNormalizer.safe(request.contactName()),
                CustomerIdentityNormalizer.safe(request.phone()),
                normalizedPhone,
                CustomerIdentityNormalizer.safe(request.whatsapp()),
                normalizedWhatsapp,
                request.addressReference().trim(),
                creditAllowed,
                limit,
                status,
                customerType
        ));
        return customer(updated);
    }

    @Transactional
    public void deleteCustomer(UUID id, UUID actorId) {
        persistence.deleteCustomer(id);
    }

    @Transactional(readOnly = true)
    public List<CustomerResponse> findCustomers(UUID userId, boolean restrictedToSeller) {
        Optional<UUID> sellerId = restrictedToSeller ? Optional.of(resolveSeller(userId)) : Optional.empty();
        return persistence.findCustomers(sellerId).stream().map(this::customer).toList();
    }

    @Transactional
    public RouteResponse assignCustomerRoute(UUID customerId, AssignCustomerRouteRequest request, UUID actorId) {
        return route(persistence.assignCustomerRoute(new CustomerRoutePort.NewCustomerRoute(customerId,
                request.routeId(), request.validFrom(), actorId)));
    }

    @Transactional
    public RouteResponse createRoute(CreateRouteRequest request) {
        return route(persistence.createRoute(new CustomerRoutePort.NewRoute("", request.name().trim(),
                CustomerIdentityNormalizer.safe(request.description()))));
    }

    @Transactional
    public RouteResponse updateRoute(UUID id, UpdateRouteRequest request) {
        return route(persistence.updateRouteIfUnassigned(id, new CustomerRoutePort.NewRoute("", request.name().trim(),
                CustomerIdentityNormalizer.safe(request.description()))));
    }

    @Transactional
    public RouteResponse setRouteActive(UUID id, boolean active) { return route(persistence.setRouteActiveIfUnassigned(id, active)); }

    @Transactional(readOnly = true)
    public List<RouteResponse> findRoutes(UUID userId, boolean restrictedToSeller) {
        Optional<UUID> sellerId = restrictedToSeller ? Optional.of(resolveSeller(userId)) : Optional.empty();
        return persistence.findRoutes(sellerId).stream().map(this::route).toList();
    }

    @Transactional
    public RouteResponse assignRoute(UUID routeId, AssignRouteRequest request, UUID actorId) {
        return route(persistence.assignRoute(new CustomerRoutePort.NewRouteAssignment(routeId,
                request.sellerId(), request.vehicleId(), request.validFrom(), actorId)));
    }

    @Transactional
    public RouteResponse unassignRoute(UUID routeId, UUID actorId) {
        return route(persistence.unassignRoute(routeId));
    }

    @Transactional(readOnly = true)
    public List<RouteHistoryResponse> getRouteHistory(UUID routeId, java.time.Instant from, java.time.Instant to) {
        return tracking.findRouteHistory(routeId, from, to).stream().map(h -> new RouteHistoryResponse(
                h.loadId(), h.date(), h.sellerName(), h.startTime(), h.endTime(), h.durationMinutes(),
                h.pointCount(), h.estimatedDistanceKm(), h.firstLat(), h.firstLon(), h.lastLat(), h.lastLon()
        )).toList();
    }

    @Transactional
    public VehicleResponse createVehicle(CreateVehicleRequest request) {
        var item = persistence.createVehicle(new CustomerRoutePort.NewVehicle("",
                CustomerIdentityNormalizer.safe(request.licensePlate()).toUpperCase(Locale.ROOT),
                CustomerIdentityNormalizer.safe(request.description())));
        return vehicle(item);
    }

    @Transactional
    public VehicleResponse updateVehicle(UUID id, UpdateVehicleRequest request) {
        return vehicle(persistence.updateVehicleIfUnassigned(id, new CustomerRoutePort.NewVehicle("",
                CustomerIdentityNormalizer.safe(request.licensePlate()).toUpperCase(Locale.ROOT),
                CustomerIdentityNormalizer.safe(request.description()))));
    }

    @Transactional
    public VehicleResponse setVehicleActive(UUID id, boolean active) { return vehicle(persistence.setVehicleActiveIfUnassigned(id, active)); }

    @Transactional(readOnly = true)
    public List<VehicleResponse> findVehicles() { return persistence.findVehicles().stream().map(this::vehicle).toList(); }

    @Transactional(readOnly = true)
    public List<SellerOptionResponse> findSellers() {
        return persistence.findSellers().stream().map(item -> new SellerOptionResponse(item.id(), item.code(),
                item.displayName(), item.status())).toList();
    }

    private UUID resolveSeller(UUID userId) {
        return persistence.findSellerIdByUserId(userId).orElseThrow(() -> new BusinessException(
                "SELLER_PROFILE_NOT_FOUND", "El usuario no tiene un perfil de vendedor activo.", ErrorCategory.FORBIDDEN));
    }

    private CustomerResponse customer(CustomerRoutePort.CustomerView item) {
        String photoUrl = item.housePhotoFileId() != null
                ? "/api/customers/" + item.id() + "/house-photo?v=" + item.housePhotoFileId()
                : null;
        return new CustomerResponse(item.id(), item.code(), item.name(), item.contactName(), item.phone(),
                item.whatsapp(), item.addressReference(), item.customerType(), item.status(), item.creditAllowed(),
                item.creditLimit(), item.currentBalance(), item.routeId(), item.routeCode(), item.routeName(),
                item.sellerId(), item.sellerName(), item.registrationState(), item.createdAt(),
                item.confirmedLatitude(), item.confirmedLongitude(), item.housePhotoFileId(), photoUrl);
    }

    private static final int MAX_PHOTO_BYTES = 5 * 1024 * 1024;

    @Transactional
    public CustomerResponse uploadHousePhoto(UUID customerId, String originalName, String mediaType, byte[] content,
                                             UUID actorId) {
        if (content == null || content.length == 0 || content.length > MAX_PHOTO_BYTES) {
            throw validation("INVALID_PHOTO_SIZE", "La fotografía de la fachada debe pesar entre 1 byte y 5 MB.");
        }
        String detected = detectImage(content);
        if (detected == null) {
            detected = mediaType != null && mediaType.startsWith("image/") ? mediaType : "image/jpeg";
        }
        String safeName = originalName == null ? "house_photo.jpg" : originalName.replaceAll("[^A-Za-z0-9._-]", "_");
        persistence.saveHousePhoto(customerId, safeName, detected, content, actorId);
        housePhotoCache.remove(customerId);
        return findCustomerById(customerId, actorId);
    }

    @Transactional
    public CustomerResponse deleteHousePhoto(UUID customerId, UUID actorId) {
        persistence.deleteHousePhoto(customerId, actorId);
        housePhotoCache.remove(customerId);
        return findCustomerById(customerId, actorId);
    }

    @Transactional(readOnly = true)
    public Optional<CustomerRoutePort.HousePhotoMeta> findHousePhotoMeta(UUID customerId) {
        var cached = housePhotoCache.get(customerId);
        if (cached != null) {
            return Optional.of(new CustomerRoutePort.HousePhotoMeta(cached.fileId(), cached.sha256()));
        }
        return persistence.findHousePhotoMeta(customerId);
    }

    @Transactional(readOnly = true)
    public CustomerRoutePort.HousePhotoFile getHousePhoto(UUID customerId) {
        var cached = housePhotoCache.get(customerId);
        if (cached != null) {
            return cached;
        }
        var loaded = persistence.findHousePhoto(customerId).orElseThrow(() -> new BusinessException("CUSTOMER_PHOTO_NOT_FOUND",
                "El cliente no tiene una fotografía de fachada registrada.", ErrorCategory.NOT_FOUND));
        housePhotoCache.put(customerId, loaded);
        return loaded;
    }

    public CustomerResponse findCustomerById(UUID customerId, UUID actorId) {
        return persistence.findCustomerById(customerId)
                .map(this::customer)
                .orElseThrow(() -> new BusinessException("CUSTOMER_NOT_FOUND", "Cliente no encontrado.", ErrorCategory.NOT_FOUND));
    }

    private String detectImage(byte[] bytes) {
        if (bytes == null || bytes.length < 4) return null;
        if (bytes.length >= 8 && (bytes[0] & 0xFF) == 0x89 && (bytes[1] & 0xFF) == 0x50 && (bytes[2] & 0xFF) == 0x4e && (bytes[3] & 0xFF) == 0x47) return "image/png";
        if ((bytes[0] & 0xFF) == 0xff && (bytes[1] & 0xFF) == 0xd8 && (bytes[2] & 0xFF) == 0xff) return "image/jpeg";
        if (bytes.length >= 12 && new String(bytes, 0, 4, java.nio.charset.StandardCharsets.US_ASCII).equals("RIFF")
                && new String(bytes, 8, 4, java.nio.charset.StandardCharsets.US_ASCII).equals("WEBP")) return "image/webp";
        return null;
    }

    private RouteResponse route(CustomerRoutePort.RouteView item) {
        return new RouteResponse(item.id(), item.code(), item.name(), item.description(), item.status(),
                item.sellerId(), item.sellerCode(), item.sellerName(), item.vehicleId(), item.vehicleCode(),
                item.licensePlate(), item.customerCount(), item.assignmentValidFrom(), item.createdAt());
    }

    private VehicleResponse vehicle(CustomerRoutePort.VehicleView item) {
        return new VehicleResponse(item.id(), item.code(), item.licensePlate(), item.description(), item.status(), item.createdAt());
    }

    private BusinessException validation(String code, String message) { return new BusinessException(code, message, ErrorCategory.VALIDATION); }
    private BusinessException conflict(String code, String message) { return new BusinessException(code, message, ErrorCategory.CONFLICT); }
}
