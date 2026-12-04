package gt.com.aguapura.infrastructure.database.adapters;

import gt.com.aguapura.application.ports.CustomerRoutePort;
import gt.com.aguapura.domain.exceptions.BusinessException;
import gt.com.aguapura.domain.exceptions.ErrorCategory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.security.MessageDigest;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.time.Instant;
import java.time.LocalDate;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

@Repository
public class JdbcCustomerRouteAdapter implements CustomerRoutePort {
    private final JdbcClient jdbc;

    public JdbcCustomerRouteAdapter(JdbcClient jdbc) { this.jdbc = jdbc; }

    @Override public boolean customerCodeExists(String code) { return exists("customer", "code", code); }
    @Override public boolean routeCodeExists(String code) { return exists("route", "code", code); }
    @Override public boolean vehicleCodeExists(String code) { return exists("vehicle", "code", code); }

    @Override
    public boolean hasPotentialDuplicate(String name, String phone, String whatsapp) {
        return Boolean.TRUE.equals(jdbc.sql("""
                SELECT EXISTS(SELECT 1 FROM customer
                WHERE status = 'ACTIVE' AND (
                    normalized_name = :name
                    OR (:phone <> '' AND normalized_phone = :phone)
                    OR (:whatsapp <> '' AND normalized_whatsapp = :whatsapp)
                ))
                """).param("name", name).param("phone", phone).param("whatsapp", whatsapp)
                .query(Boolean.class).single());
    }

    @Override
    public CustomerView createCustomer(NewCustomer item) {
        UUID id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO customer(id, code, name, normalized_name, contact_name, phone, normalized_phone,
                    whatsapp, normalized_whatsapp, address_reference, customer_type, credit_allowed,
                    credit_limit, created_by, registration_state)
                VALUES (:id, 'CLI-' || lpad(nextval('customer_code_seq')::text, 6, '0'), :name, :normalizedName, :contactName, :phone, :normalizedPhone,
                    :whatsapp, :normalizedWhatsapp, :address, :type, :creditAllowed, :creditLimit,
                    :createdBy, :registrationState)
                """).param("id", id).param("name", item.name())
                .param("normalizedName", item.normalizedName()).param("contactName", item.contactName())
                .param("phone", item.phone()).param("normalizedPhone", item.normalizedPhone())
                .param("whatsapp", item.whatsapp()).param("normalizedWhatsapp", item.normalizedWhatsapp())
                .param("address", item.addressReference()).param("type", item.customerType())
                .param("creditAllowed", item.creditAllowed()).param("creditLimit", item.creditLimit())
                .param("createdBy", item.createdBy())
                .param("registrationState", "PROVISIONAL".equals(item.customerType()) ? "PENDING_REVIEW" : "ACTIVE")
                .update();
        return findCustomer(id);
    }

    @Override
    public CustomerView updateCustomer(UUID id, UpdateCustomer item) {
        if (!Boolean.TRUE.equals(jdbc.sql("SELECT EXISTS(SELECT 1 FROM customer WHERE id = :id)")
                .param("id", id).query(Boolean.class).single())) {
            throw notFound("CUSTOMER_NOT_FOUND", "No se encontró el cliente.");
        }
        String status = (item.status() != null && !item.status().isBlank()) ? item.status() : "ACTIVE";
        String requestedType = (item.customerType() != null && !item.customerType().isBlank()) ? item.customerType() : null;
        jdbc.sql("""
                UPDATE customer
                SET name = :name,
                    normalized_name = :normalizedName,
                    contact_name = :contactName,
                    phone = :phone,
                    normalized_phone = :normalizedPhone,
                    whatsapp = :whatsapp,
                    normalized_whatsapp = :normalizedWhatsapp,
                    address_reference = :address,
                    credit_allowed = :creditAllowed,
                    credit_limit = :creditLimit,
                    status = :status,
                    customer_type = CASE
                        WHEN :creditAllowed THEN 'PERMANENT'
                        WHEN :requestedType IS NOT NULL THEN :requestedType
                        ELSE customer_type END,
                    registration_state = CASE
                        WHEN :creditAllowed THEN 'ACTIVE'
                        WHEN :requestedType = 'PERMANENT' THEN 'ACTIVE'
                        ELSE registration_state END
                WHERE id = :id
                """).param("id", id)
                .param("name", item.name())
                .param("normalizedName", item.normalizedName())
                .param("contactName", item.contactName())
                .param("phone", item.phone())
                .param("normalizedPhone", item.normalizedPhone())
                .param("whatsapp", item.whatsapp())
                .param("normalizedWhatsapp", item.normalizedWhatsapp())
                .param("address", item.addressReference())
                .param("creditAllowed", item.creditAllowed())
                .param("creditLimit", item.creditLimit())
                .param("status", status)
                .param("requestedType", requestedType, java.sql.Types.VARCHAR)
                .update();
        return findCustomer(id);
    }

    @Override
    public void deleteCustomer(UUID id) {
        if (!Boolean.TRUE.equals(jdbc.sql("SELECT EXISTS(SELECT 1 FROM customer WHERE id = :id)")
                .param("id", id).query(Boolean.class).single())) {
            throw notFound("CUSTOMER_NOT_FOUND", "No se encontró el cliente.");
        }

        boolean hasOperations = Boolean.TRUE.equals(jdbc.sql("""
                SELECT EXISTS(
                    SELECT 1 FROM sale WHERE customer_id = :id
                    UNION ALL
                    SELECT 1 FROM customer_return WHERE customer_id = :id
                    UNION ALL
                    SELECT 1 FROM credit_payment WHERE customer_id = :id
                    UNION ALL
                    SELECT 1 FROM credit_account_entry WHERE customer_id = :id
                    UNION ALL
                    SELECT 1 FROM jug_loan_event WHERE customer_id = :id
                    UNION ALL
                    SELECT 1 FROM route_tracking_point WHERE customer_id = :id
                    UNION ALL
                    SELECT 1 FROM customer_merge WHERE source_customer_id = :id OR target_customer_id = :id
                    UNION ALL
                    SELECT 1 FROM customer_registration_review WHERE customer_id = :id OR target_customer_id = :id
                    UNION ALL
                    SELECT 1 FROM customer WHERE id = :id AND (current_balance > 0)
                )
                """).param("id", id).query(Boolean.class).single());

        if (hasOperations) {
            throw new BusinessException("CUSTOMER_HAS_OPERATIONS",
                    "El cliente cuenta con operaciones registradas (ventas, pagos, visitas o préstamos) y no se puede eliminar físicamente. Cámbielo a estado Inactivo para darlo de baja de la ruta.",
                    ErrorCategory.CONFLICT);
        }

        jdbc.sql("DELETE FROM customer_route WHERE customer_id = :id").param("id", id).update();
        jdbc.sql("DELETE FROM customer_special_price WHERE customer_id = :id").param("id", id).update();
        jdbc.sql("DELETE FROM customer_discount_rule WHERE customer_id = :id").param("id", id).update();
        jdbc.sql("DELETE FROM customer WHERE id = :id").param("id", id).update();
    }

    @Override
    public List<CustomerView> findCustomers(Optional<UUID> sellerId) {
        String filter = sellerId.isPresent() ? " AND ra.seller_id = :sellerId" : "";
        var statement = jdbc.sql(customerSelect() + filter + " ORDER BY c.name, c.code");
        if (sellerId.isPresent()) statement = statement.param("sellerId", sellerId.get());
        return statement.query((rs, rowNum) -> customerRow(rs)).list();
    }

    @Override
    public List<CustomerView> findActiveCustomersByRoute(UUID routeId) {
        return jdbc.sql(customerSelect() + " AND cr.route_id = :routeId AND c.status <> 'INACTIVE' ORDER BY c.name, c.code")
                .param("routeId", routeId)
                .query((rs, rowNum) -> customerRow(rs))
                .list();
    }

    @Override
    public Optional<CustomerView> findCustomerById(UUID id) {
        return jdbc.sql(customerSelect() + " AND c.id = :id")
                .param("id", id)
                .query((rs, rowNum) -> customerRow(rs))
                .optional();
    }

    @Override
    public RouteView assignCustomerRoute(NewCustomerRoute item) {
        ensureActive("customer", item.customerId(), "CUSTOMER_NOT_FOUND", "No se encontró el cliente activo.");
        ensureActive("route", item.routeId(), "ROUTE_NOT_FOUND", "No se encontró la ruta activa.");
        var previous = jdbc.sql("SELECT valid_from FROM customer_route WHERE customer_id = :id AND valid_to IS NULL")
                .param("id", item.customerId()).query(LocalDate.class).optional();
        closePrevious("customer_route", "customer_id", item.customerId(), item.validFrom(), previous);
        jdbc.sql("""
                INSERT INTO customer_route(id, customer_id, route_id, valid_from, assigned_by)
                VALUES (:id, :customerId, :routeId, :validFrom, :assignedBy)
                """).param("id", UUID.randomUUID()).param("customerId", item.customerId())
                .param("routeId", item.routeId()).param("validFrom", item.validFrom())
                .param("assignedBy", item.assignedBy()).update();
        return findRoute(item.routeId());
    }

    @Override
    public RouteView createRoute(NewRoute item) {
        UUID id = UUID.randomUUID();
        jdbc.sql("INSERT INTO route(id, code, name, description) VALUES (:id, 'RUT-' || lpad(nextval('route_code_seq')::text, 6, '0'), :name, :description)")
                .param("id", id).param("name", item.name())
                .param("description", item.description()).update();
        var route = findRoute(id);
        UUID locationId = UUID.randomUUID();
        String rawCode = route.code().replace("RUT-", "");
        String invCode = ("IR-" + (rawCode.isBlank() ? locationId.toString().substring(0, 6) : rawCode)).toUpperCase(Locale.ROOT);
        if (invCode.length() > 40) invCode = invCode.substring(0, 40);
        String invName = "Inventario " + route.name();
        if (invName.length() > 160) invName = invName.substring(0, 160);
        jdbc.sql("""
                INSERT INTO inventory_location(id, code, name, location_type, route_id, active)
                VALUES (:id, :code, :name, 'ROUTE', :routeId, true)
                ON CONFLICT (route_id) DO UPDATE SET active = true
                """).param("id", locationId).param("code", invCode).param("name", invName).param("routeId", id).update();
        return route;
    }

    @Override
    public RouteView updateRouteIfUnassigned(UUID id, NewRoute item) {
        int updated = jdbc.sql("""
                UPDATE route SET name = :name, description = :description
                WHERE id = :id AND NOT EXISTS (
                    SELECT 1 FROM route_assignment ra WHERE ra.route_id = :id
                    AND ra.valid_from <= current_date AND (ra.valid_to IS NULL OR ra.valid_to >= current_date)
                )
                """).param("id", id).param("name", item.name()).param("description", item.description()).update();
        if (updated == 0) throw new BusinessException("ROUTE_ASSIGNED", "La ruta no se puede modificar mientras esté asignada.", ErrorCategory.CONFLICT);
        return findRoute(id);
    }

    @Override
    public RouteView setRouteActiveIfUnassigned(UUID id, boolean active) {
        updateUnassigned("route", "route_id", id, "status", active ? "ACTIVE" : "INACTIVE");
        return findRoute(id);
    }

    @Override
    public List<RouteView> findRoutes(Optional<UUID> sellerId) {
        String filter = sellerId.isPresent() ? " WHERE ra.seller_id = :sellerId" : "";
        var statement = jdbc.sql(routeSelect() + filter + " ORDER BY r.name, r.code");
        if (sellerId.isPresent()) statement = statement.param("sellerId", sellerId.get());
        return statement.query((rs, rowNum) -> routeRow(rs)).list();
    }

    @Override
    public Optional<RouteView> findRouteById(UUID routeId) {
        return jdbc.sql(routeSelect() + " WHERE r.id = :id")
                .param("id", routeId)
                .query((rs, rowNum) -> routeRow(rs))
                .optional();
    }

    @Override
    public VehicleView createVehicle(NewVehicle item) {
        UUID id = UUID.randomUUID();
        jdbc.sql("INSERT INTO vehicle(id, code, license_plate, description) VALUES (:id, 'VEH-' || lpad(nextval('vehicle_code_seq')::text, 6, '0'), :plate, :description)")
                .param("id", id)
                .param("plate", item.licensePlate().isBlank() ? null : item.licensePlate(), Types.VARCHAR)
                .param("description", item.description()).update();
        return findVehicle(id);
    }

    @Override
    public VehicleView updateVehicleIfUnassigned(UUID id, NewVehicle item) {
        int updated = jdbc.sql("""
                UPDATE vehicle SET license_plate = :plate, description = :description
                WHERE id = :id AND NOT EXISTS (
                    SELECT 1 FROM route_assignment ra WHERE ra.vehicle_id = :id
                    AND ra.valid_from <= current_date AND (ra.valid_to IS NULL OR ra.valid_to >= current_date)
                )
                """).param("id", id).param("plate", item.licensePlate().isBlank() ? null : item.licensePlate(), Types.VARCHAR)
                .param("description", item.description()).update();
        if (updated == 0) throw new BusinessException("VEHICLE_ASSIGNED", "El vehículo no se puede modificar mientras esté asignado.", ErrorCategory.CONFLICT);
        return findVehicle(id);
    }

    @Override
    public VehicleView setVehicleActiveIfUnassigned(UUID id, boolean active) {
        updateUnassigned("vehicle", "vehicle_id", id, "status", active ? "ACTIVE" : "INACTIVE");
        return findVehicle(id);
    }

    @Override
    public List<VehicleView> findVehicles() {
        return jdbc.sql("SELECT id, code, license_plate, description, status, created_at FROM vehicle ORDER BY code")
                .query((rs, rowNum) -> vehicleRow(rs)).list();
    }

    @Override
    public List<SellerOption> findSellers() {
        return jdbc.sql("SELECT id, code, display_name, status FROM seller ORDER BY display_name, code")
                .query((rs, rowNum) -> new SellerOption(rs.getObject("id", UUID.class), rs.getString("code"),
                        rs.getString("display_name"), rs.getString("status"))).list();
    }

    @Override
    public RouteView assignRoute(NewRouteAssignment item) {
        ensureActive("route", item.routeId(), "ROUTE_NOT_FOUND", "No se encontró la ruta activa.");
        ensureActive("seller", item.sellerId(), "SELLER_NOT_FOUND", "No se encontró el vendedor activo.");
        if (item.vehicleId() != null) ensureActive("vehicle", item.vehicleId(), "VEHICLE_NOT_FOUND", "No se encontró el vehículo activo.");
        var previous = jdbc.sql("SELECT valid_from FROM route_assignment WHERE route_id = :id AND valid_to IS NULL")
                .param("id", item.routeId()).query(LocalDate.class).optional();
        if (previous.isPresent()) {
            if (!item.validFrom().isAfter(previous.get())) {
                jdbc.sql("""
                        UPDATE route_assignment
                        SET seller_id = :sellerId, vehicle_id = :vehicleId, valid_from = :validFrom, assigned_by = :assignedBy
                        WHERE route_id = :routeId AND valid_to IS NULL
                        """).param("sellerId", item.sellerId()).param("vehicleId", item.vehicleId(), Types.OTHER)
                        .param("validFrom", item.validFrom()).param("assignedBy", item.assignedBy())
                        .param("routeId", item.routeId()).update();
                return findRoute(item.routeId());
            } else {
                closePrevious("route_assignment", "route_id", item.routeId(), item.validFrom(), previous);
            }
        }
        jdbc.sql("""
                INSERT INTO route_assignment(id, route_id, seller_id, vehicle_id, valid_from, assigned_by)
                VALUES (:id, :routeId, :sellerId, :vehicleId, :validFrom, :assignedBy)
                """).param("id", UUID.randomUUID()).param("routeId", item.routeId())
                .param("sellerId", item.sellerId()).param("vehicleId", item.vehicleId(), Types.OTHER)
                .param("validFrom", item.validFrom()).param("assignedBy", item.assignedBy()).update();
        return findRoute(item.routeId());
    }

    @Override
    public RouteView unassignRoute(UUID routeId) {
        ensureActive("route", routeId, "ROUTE_NOT_FOUND", "No se encontró la ruta activa.");
        jdbc.sql("DELETE FROM route_assignment WHERE route_id = :routeId")
                .param("routeId", routeId).update();
        return findRoute(routeId);
    }

    @Override
    public Optional<UUID> findSellerIdByUserId(UUID userId) {
        return jdbc.sql("SELECT id FROM seller WHERE user_id = :userId AND status = 'ACTIVE'")
                .param("userId", userId).query(UUID.class).optional();
    }

    private CustomerView findCustomer(UUID id) {
        return jdbc.sql(customerSelect() + " AND c.id = :id").param("id", id)
                .query((rs, rowNum) -> customerRow(rs)).optional()
                .orElseThrow(() -> notFound("CUSTOMER_NOT_FOUND", "No se encontró el cliente."));
    }

    private RouteView findRoute(UUID id) {
        return jdbc.sql(routeSelect() + " WHERE r.id = :id").param("id", id)
                .query((rs, rowNum) -> routeRow(rs)).optional()
                .orElseThrow(() -> notFound("ROUTE_NOT_FOUND", "No se encontró la ruta."));
    }

    private VehicleView findVehicle(UUID id) {
        return jdbc.sql("SELECT id, code, license_plate, description, status, created_at FROM vehicle WHERE id = :id")
                .param("id", id).query((rs, rowNum) -> vehicleRow(rs)).optional()
                .orElseThrow(() -> notFound("VEHICLE_NOT_FOUND", "No se encontró el vehículo."));
    }

    private String customerSelect() {
        return """
                SELECT c.id, c.code, c.name, c.contact_name, c.phone, c.whatsapp, c.address_reference,
                       c.customer_type, c.status, c.credit_allowed, c.credit_limit, c.current_balance,
                       c.registration_state, c.created_at, r.id AS route_id, r.code AS route_code,
                       r.name AS route_name, s.id AS seller_id, s.display_name AS seller_name,
                       loc.latitude AS confirmed_latitude, loc.longitude AS confirmed_longitude,
                       c.house_photo_file_id
                FROM customer c
                LEFT JOIN LATERAL (
                    SELECT route_id FROM customer_route cr
                    WHERE cr.customer_id = c.id AND cr.valid_from <= current_date
                      AND (cr.valid_to IS NULL OR cr.valid_to >= current_date)
                    ORDER BY cr.valid_from DESC LIMIT 1
                ) cr ON true
                LEFT JOIN route r ON r.id = cr.route_id
                LEFT JOIN LATERAL (
                    SELECT seller_id FROM route_assignment ra0
                    WHERE ra0.route_id = r.id AND (ra0.valid_to IS NULL OR ra0.valid_to >= current_date)
                    ORDER BY CASE WHEN ra0.valid_from <= current_date THEN 0 ELSE 1 END, ra0.valid_from DESC LIMIT 1
                ) ra ON true
                LEFT JOIN seller s ON s.id = ra.seller_id
                LEFT JOIN customer_confirmed_location loc ON loc.customer_id = c.id AND loc.status = 'ACTIVE'
                WHERE 1=1
                """;
    }

    private String routeSelect() {
        return """
                SELECT r.id, r.code, r.name, r.description, r.status, r.created_at,
                       s.id AS seller_id, s.code AS seller_code, s.display_name AS seller_name,
                       v.id AS vehicle_id, v.code AS vehicle_code, v.license_plate,
                       ra.valid_from AS assignment_valid_from,
                       (SELECT count(*) FROM customer_route cr WHERE cr.route_id = r.id
                         AND cr.valid_from <= current_date AND (cr.valid_to IS NULL OR cr.valid_to >= current_date)) AS customer_count
                FROM route r
                LEFT JOIN LATERAL (
                    SELECT seller_id, vehicle_id, valid_from FROM route_assignment ra0
                    WHERE ra0.route_id = r.id AND (ra0.valid_to IS NULL OR ra0.valid_to >= current_date)
                    ORDER BY CASE WHEN ra0.valid_from <= current_date THEN 0 ELSE 1 END, ra0.valid_from DESC LIMIT 1
                ) ra ON true
                LEFT JOIN seller s ON s.id = ra.seller_id
                LEFT JOIN vehicle v ON v.id = ra.vehicle_id
                """;
    }

    private CustomerView customerRow(ResultSet rs) throws SQLException {
        return new CustomerView(rs.getObject("id", UUID.class), rs.getString("code"), rs.getString("name"),
                rs.getString("contact_name"), rs.getString("phone"), rs.getString("whatsapp"),
                rs.getString("address_reference"), rs.getString("customer_type"), rs.getString("status"),
                rs.getBoolean("credit_allowed"), rs.getBigDecimal("credit_limit"), rs.getBigDecimal("current_balance"),
                rs.getObject("route_id", UUID.class), rs.getString("route_code"), rs.getString("route_name"),
                rs.getObject("seller_id", UUID.class), rs.getString("seller_name"), rs.getString("registration_state"),
                instant(rs, "created_at"), rs.getBigDecimal("confirmed_latitude"), rs.getBigDecimal("confirmed_longitude"),
                rs.getObject("house_photo_file_id", UUID.class));
    }

    @Override
    public UUID saveHousePhoto(UUID customerId, String originalName, String mediaType, byte[] content, UUID actorId) {
        UUID previousFileId = jdbc.sql("SELECT house_photo_file_id FROM customer WHERE id = :customerId")
                .param("customerId", customerId)
                .query(UUID.class)
                .optional()
                .orElse(null);

        UUID fileId = UUID.randomUUID();
        String extension = switch (mediaType != null ? mediaType : "") {
            case "image/png" -> ".png";
            case "image/jpeg" -> ".jpg";
            case "image/webp" -> ".webp";
            default -> ".jpg";
        };
        String storageKey = "customers/" + fileId + extension;
        String sha256 = sha256(content);

        jdbc.sql("""
                INSERT INTO file_object(id, storage_key, original_name, media_type, size_bytes, sha256, created_by, content)
                VALUES (:id, :storageKey, :originalName, :mediaType, :sizeBytes, :sha256, :createdBy, :content)
                """)
                .param("id", fileId)
                .param("storageKey", storageKey)
                .param("originalName", originalName != null ? originalName : "house_photo" + extension)
                .param("mediaType", mediaType != null ? mediaType : "image/jpeg")
                .param("sizeBytes", content.length)
                .param("sha256", sha256)
                .param("createdBy", actorId)
                .param("content", content)
                .update();

        int updated = jdbc.sql("""
                UPDATE customer
                SET house_photo_file_id = :fileId,
                    updated_at = now()
                WHERE id = :customerId
                """)
                .param("fileId", fileId)
                .param("customerId", customerId)
                .update();

        if (updated != 1) {
            throw new BusinessException("CUSTOMER_NOT_FOUND", "Cliente no encontrado.", ErrorCategory.NOT_FOUND);
        }

        if (previousFileId != null) {
            jdbc.sql("UPDATE file_object SET status = 'DELETED' WHERE id = :id")
                    .param("id", previousFileId)
                    .update();
        }

        return fileId;
    }

    @Override
    public void deleteHousePhoto(UUID customerId, UUID actorId) {
        UUID previousFileId = jdbc.sql("SELECT house_photo_file_id FROM customer WHERE id = :customerId")
                .param("customerId", customerId)
                .query(UUID.class)
                .optional()
                .orElse(null);

        jdbc.sql("""
                UPDATE customer
                SET house_photo_file_id = NULL,
                    updated_at = now()
                WHERE id = :customerId
                """)
                .param("customerId", customerId)
                .update();

        if (previousFileId != null) {
            jdbc.sql("UPDATE file_object SET status = 'DELETED' WHERE id = :id")
                    .param("id", previousFileId)
                    .update();
        }
    }

    @Override
    public Optional<HousePhotoMeta> findHousePhotoMeta(UUID customerId) {
        return jdbc.sql("""
                SELECT f.id, f.sha256
                FROM customer c
                JOIN file_object f ON f.id = c.house_photo_file_id
                WHERE c.id = :customerId AND f.status = 'ACTIVE'
                """)
                .param("customerId", customerId)
                .query((rs, rowNum) -> new HousePhotoMeta(
                        rs.getObject("id", UUID.class),
                        rs.getString("sha256")
                ))
                .optional();
    }

    @Override
    public Optional<HousePhotoFile> findHousePhoto(UUID customerId) {
        return jdbc.sql("""
                SELECT f.id, f.media_type, f.content, f.sha256
                FROM customer c
                JOIN file_object f ON f.id = c.house_photo_file_id
                WHERE c.id = :customerId AND f.status = 'ACTIVE'
                """)
                .param("customerId", customerId)
                .query((rs, rowNum) -> new HousePhotoFile(
                        rs.getObject("id", UUID.class),
                        rs.getString("media_type"),
                        rs.getBytes("content"),
                        rs.getString("sha256")
                ))
                .optional();
    }

    private String sha256(byte[] bytes) {
        try {
            var digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(bytes));
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    private RouteView routeRow(ResultSet rs) throws SQLException {
        return new RouteView(rs.getObject("id", UUID.class), rs.getString("code"), rs.getString("name"),
                rs.getString("description"), rs.getString("status"), rs.getObject("seller_id", UUID.class),
                rs.getString("seller_code"), rs.getString("seller_name"), rs.getObject("vehicle_id", UUID.class),
                rs.getString("vehicle_code"), rs.getString("license_plate"), rs.getLong("customer_count"),
                rs.getObject("assignment_valid_from", LocalDate.class), instant(rs, "created_at"));
    }

    private VehicleView vehicleRow(ResultSet rs) throws SQLException {
        return new VehicleView(rs.getObject("id", UUID.class), rs.getString("code"), rs.getString("license_plate"),
                rs.getString("description"), rs.getString("status"), instant(rs, "created_at"));
    }

    private Instant instant(ResultSet rs, String column) throws SQLException {
        var timestamp = rs.getTimestamp(column);
        return timestamp == null ? null : timestamp.toInstant();
    }

    private boolean exists(String table, String column, String value) {
        String allowed = switch (table + "." + column) {
            case "customer.code" -> "SELECT EXISTS(SELECT 1 FROM customer WHERE code = :value)";
            case "route.code" -> "SELECT EXISTS(SELECT 1 FROM route WHERE code = :value)";
            case "vehicle.code" -> "SELECT EXISTS(SELECT 1 FROM vehicle WHERE code = :value)";
            default -> throw new IllegalArgumentException("Consulta no permitida");
        };
        return Boolean.TRUE.equals(jdbc.sql(allowed).param("value", value).query(Boolean.class).single());
    }

    private void ensureActive(String table, UUID id, String code, String message) {
        String sql = switch (table) {
            case "customer" -> "SELECT EXISTS(SELECT 1 FROM customer WHERE id = :id AND status = 'ACTIVE')";
            case "route" -> "SELECT EXISTS(SELECT 1 FROM route WHERE id = :id AND status = 'ACTIVE')";
            case "seller" -> "SELECT EXISTS(SELECT 1 FROM seller WHERE id = :id AND status = 'ACTIVE')";
            case "vehicle" -> "SELECT EXISTS(SELECT 1 FROM vehicle WHERE id = :id AND status = 'ACTIVE')";
            default -> throw new IllegalArgumentException("Entidad no permitida");
        };
        if (!Boolean.TRUE.equals(jdbc.sql(sql).param("id", id).query(Boolean.class).single())) throw notFound(code, message);
    }

    private void closePrevious(String table, String idColumn, UUID entityId, LocalDate newFrom,
                               Optional<LocalDate> previousFrom) {
        if (previousFrom.isEmpty()) return;
        if (!newFrom.isAfter(previousFrom.get())) {
            throw new BusinessException("ASSIGNMENT_DATE_OVERLAP",
                    "La nueva vigencia debe comenzar después de la asignación vigente.", ErrorCategory.CONFLICT);
        }
        String sql = switch (table + "." + idColumn) {
            case "customer_route.customer_id" -> "UPDATE customer_route SET valid_to = :validTo WHERE customer_id = :id AND valid_to IS NULL";
            case "route_assignment.route_id" -> "UPDATE route_assignment SET valid_to = :validTo WHERE route_id = :id AND valid_to IS NULL";
            default -> throw new IllegalArgumentException("Asignación no permitida");
        };
        jdbc.sql(sql).param("validTo", newFrom.minusDays(1)).param("id", entityId).update();
    }

    private void updateUnassigned(String table, String assignmentColumn, UUID id, String column, String value) {
        String sql = "UPDATE " + table + " SET " + column + " = :value WHERE id = :id AND NOT EXISTS ("
                + "SELECT 1 FROM route_assignment ra WHERE ra." + assignmentColumn + " = :id "
                + "AND ra.valid_from <= current_date AND (ra.valid_to IS NULL OR ra.valid_to >= current_date))";
        if (jdbc.sql(sql).param("id", id).param("value", value).update() == 0) {
            throw new BusinessException(table.toUpperCase() + "_ASSIGNED", "No se puede cambiar mientras esté asignado.", ErrorCategory.CONFLICT);
        }
    }

    private BusinessException notFound(String code, String message) {
        return new BusinessException(code, message, ErrorCategory.NOT_FOUND);
    }
}
