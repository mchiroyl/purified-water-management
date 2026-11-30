package gt.com.aguapura.presentation.controllers;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Base64;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class DashboardSseAndAggregationIntegrationTest {

    @Container
    @SuppressWarnings({"deprecation", "resource"})
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine");

    private static final String TEST_SECRET = Base64.getEncoder().encodeToString(
            "aguapura-integration-test-secret-key-32-bytes-minimum".getBytes(StandardCharsets.UTF_8));

    @DynamicPropertySource
    static void configureProperties(DynamicPropertyRegistry registry) {
        if (!POSTGRES.isRunning()) {
            POSTGRES.start();
        }
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("app.security.secret-base64", () -> TEST_SECRET);
        registry.add("app.bootstrap.password", () -> "BootstrapAdmin#2026!");
        registry.add("app.bootstrap.force-password-change", () -> "false");
    }

    @LocalServerPort
    int port;

    @Autowired
    JdbcClient jdbc;

    @Autowired
    PasswordEncoder passwordEncoder;

    @Autowired
    ObjectMapper mapper;

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    @Test
    void flywayV56IndexesExistAndSsePlusSqlSummaryWorkEndToEnd() throws Exception {
        // 1. Verificar que la migración V56 creó los índices esperados en PostgreSQL
        Long indexCount = jdbc.sql("""
                SELECT count(*) FROM pg_indexes
                WHERE indexname IN ('idx_sale_created_at_desc', 'idx_settlement_calculated_at_desc', 'idx_route_load_planned_date_desc')
                """).query(Long.class).single();
        assertThat(indexCount).isEqualTo(3L);

        // 2. Obtener token de administrador y crear vendedor con dispositivo activo
        String adminToken = login("admin", "BootstrapAdmin#2026!", "admin-pc");
        UUID sellerUserId = UUID.randomUUID();
        UUID sellerDeviceId = UUID.randomUUID();
        UUID sellerId = UUID.randomUUID();
        UUID routeId = UUID.randomUUID();
        UUID warehouseId = UUID.randomUUID();
        UUID routeLocId = UUID.randomUUID();
        UUID productId = UUID.randomUUID();
        UUID presentationId = UUID.randomUUID();
        UUID customerId = UUID.randomUUID();
        UUID loadId = UUID.randomUUID();
        UUID unitId = jdbc.sql("SELECT id FROM unit_of_measure WHERE code='GARRAFON'").query(UUID.class).single();
        UUID adminId = jdbc.sql("SELECT id FROM app_user WHERE username='admin'").query(UUID.class).single();

        // Configurar empresa si no existe
        Long companyCount = jdbc.sql("SELECT count(*) FROM company_configuration").query(Long.class).single();
        if (companyCount == 0) {
            jdbc.sql("""
                    INSERT INTO company_configuration(id, commercial_name, legal_name, tax_id, address, currency_code, timezone, receipt_prefix, next_receipt_number)
                    VALUES (gen_random_uuid(), 'Agua Pura Test', 'Agua Pura S.A.', '123456-7', 'Zona 1', 'GTQ', 'America/Guatemala', 'REC', 1)
                    """).update();
        }

        // Crear usuario VENDEDOR + dispositivo
        jdbc.sql("""
                INSERT INTO app_user(id, username, email, password_hash, status, must_change_password)
                VALUES (:id, 'vendedor1', 'vendedor1@test.local', :hash, 'ACTIVE', false)
                """).param("id", sellerUserId).param("hash", passwordEncoder.encode("VendedorPass#2026!")).update();
        UUID sellerRoleId = jdbc.sql("SELECT id FROM role WHERE code='VENDEDOR'").query(UUID.class).single();
        jdbc.sql("INSERT INTO user_role(user_id, role_id) VALUES (:u, :r)").param("u", sellerUserId).param("r", sellerRoleId).update();
        jdbc.sql("""
                INSERT INTO device(id, user_id, friendly_name, status)
                VALUES (:id, :u, 'Phone-01', 'ACTIVE')
                """).param("id", sellerDeviceId).param("u", sellerUserId).update();
        jdbc.sql("""
                INSERT INTO seller(id, user_id, code, display_name, status)
                VALUES (:id, :u, 'VEN-001', 'Carlos Ruta', 'ACTIVE')
                """).param("id", sellerId).param("u", sellerUserId).update();

        // Catálogo, ubicaciones, ruta, cliente, precio y carga iniciada
        jdbc.sql("INSERT INTO product(id, code, name, base_unit_id, active, controls_inventory) VALUES (:id, 'GAR20', 'Garrafon 20L', :u, true, true)")
                .param("id", productId).param("u", unitId).update();
        jdbc.sql("INSERT INTO product_presentation(id, product_id, code, name, unit_id, active) VALUES (:id, :p, 'GAR20-U', 'Garrafon', :u, true)")
                .param("id", presentationId).param("p", productId).param("u", unitId).update();
        jdbc.sql("INSERT INTO presentation_conversion(id, presentation_id, base_unit_id, conversion_factor) VALUES (gen_random_uuid(), :pr, :u, 1)")
                .param("pr", presentationId).param("u", unitId).update();

        UUID priceListId = UUID.randomUUID();
        UUID priceVersionId = UUID.randomUUID();
        jdbc.sql("INSERT INTO price_list(id, code, name, status, currency_code) VALUES (:id, 'PL-GEN', 'General', 'ACTIVE', 'GTQ')")
                .param("id", priceListId).update();
        jdbc.sql("INSERT INTO price_version(id, price_list_id, version_number, valid_from, status, created_by) VALUES (:id, :pl, 1, now() - interval '1 day', 'ACTIVE', :u)")
                .param("id", priceVersionId).param("pl", priceListId).param("u", adminId).update();
        jdbc.sql("INSERT INTO price_tier(id, price_version_id, product_presentation_id, min_base_units, unit_price) VALUES (gen_random_uuid(), :pv, :pr, 1, 15.00)")
                .param("pv", priceVersionId).param("pr", presentationId).update();

        jdbc.sql("INSERT INTO route(id, code, name, status) VALUES (:id, 'RUT-01', 'Ruta Centro', 'ACTIVE')")
                .param("id", routeId).update();
        jdbc.sql("INSERT INTO route_assignment(id, route_id, seller_id, valid_from, assigned_by) VALUES (gen_random_uuid(), :r, :s, current_date - 1, :a)")
                .param("r", routeId).param("s", sellerId).param("a", adminId).update();
        jdbc.sql("INSERT INTO inventory_location(id, code, name, location_type, active) VALUES (:id, 'BOD-01', 'Bodega Central', 'WAREHOUSE', true)")
                .param("id", warehouseId).update();
        jdbc.sql("INSERT INTO inventory_location(id, code, name, location_type, route_id, active) VALUES (:id, 'IR-01', 'Ruta Centro Inv', 'ROUTE', :r, true)")
                .param("id", routeLocId).param("r", routeId).update();
        jdbc.sql("INSERT INTO inventory_balance(location_id, product_id, quantity_base_units) VALUES (:l, :p, 100)")
                .param("l", warehouseId).param("p", productId).update();
        jdbc.sql("INSERT INTO inventory_balance(location_id, product_id, quantity_base_units) VALUES (:l, :p, 50)")
                .param("l", routeLocId).param("p", productId).update();

        jdbc.sql("""
                INSERT INTO customer(id, code, name, normalized_name, address_reference, customer_type, status, registration_state, created_by)
                VALUES (:id, 'CLI-001', 'Tienda El Sol', 'tienda el sol', 'Zona 1', 'PERMANENT', 'ACTIVE', 'ACTIVE', :a)
                """).param("id", customerId).param("a", adminId).update();
        jdbc.sql("INSERT INTO customer_route(id, customer_id, route_id, valid_from, assigned_by) VALUES (gen_random_uuid(), :c, :r, current_date - 1, :a)")
                .param("c", customerId).param("r", routeId).param("a", adminId).update();

        LocalDate gtToday = LocalDate.now(ZoneId.of("America/Guatemala"));
        jdbc.sql("""
                INSERT INTO route_load(id, route_id, source_location_id, target_location_id, planned_date, load_type, status,
                    created_by, warehouse_confirmed_by, warehouse_confirmed_device_id, warehouse_confirmed_at,
                    seller_received_by, seller_received_device_id, seller_received_at,
                    started_by, started_device_id, started_at)
                VALUES (:id, :r, :src, :dst, :plannedDate, 'INITIAL', 'STARTED',
                    :a, :a, :sdev, now(), :su, :sdev, now(), :su, :sdev, now())
                """)
                .param("id", loadId).param("r", routeId).param("src", warehouseId).param("dst", routeLocId)
                .param("plannedDate", gtToday)
                .param("a", adminId).param("su", sellerUserId).param("sdev", sellerDeviceId).update();
        jdbc.sql("INSERT INTO route_load_item(id, route_load_id, product_id, quantity_base_units) VALUES (gen_random_uuid(), :l, :p, 50)")
                .param("l", loadId).param("p", productId).update();

        String sellerToken = login("vendedor1", "VendedorPass#2026!", "Phone-01", sellerDeviceId);

        // 3. Verificar seguridad SSE: VENDEDOR recibe 403 Forbidden
        var sellerSseResp = http.send(HttpRequest.newBuilder(URI.create(url("/api/dashboard/stream")))
                .header("Authorization", "Bearer " + sellerToken)
                .header("Accept", "text/event-stream")
                .GET().build(), HttpResponse.BodyHandlers.discarding());
        assertThat(sellerSseResp.statusCode()).isEqualTo(403);

        // 4. Verificar CORS preflight OPTIONS en /api/dashboard/stream
        var corsResp = http.send(HttpRequest.newBuilder(URI.create(url("/api/dashboard/stream")))
                .method("OPTIONS", HttpRequest.BodyPublishers.noBody())
                .header("Origin", "https://purified-water-management.vercel.app")
                .header("Access-Control-Request-Method", "GET")
                .header("Access-Control-Request-Headers", "Authorization,Accept,Last-Event-ID")
                .build(), HttpResponse.BodyHandlers.discarding());
        assertThat(corsResp.statusCode()).isBetween(200, 204);
        assertThat(corsResp.headers().firstValue("Access-Control-Allow-Origin"))
                .contains("https://purified-water-management.vercel.app");

        // 5. Abrir stream SSE real como ADMINISTRADOR y esperar evento 'connected' + 'dashboard-update' tras POST /api/sales
        var sseStreamFuture = CompletableFuture.supplyAsync(() -> {
            try {
                var req = HttpRequest.newBuilder(URI.create(url("/api/dashboard/stream")))
                        .header("Authorization", "Bearer " + adminToken)
                        .header("Accept", "text/event-stream")
                        .GET().build();
                var resp = http.send(req, HttpResponse.BodyHandlers.ofInputStream());
                assertThat(resp.statusCode()).isEqualTo(200);
                assertThat(resp.headers().firstValue("X-Accel-Buffering")).contains("no");
                try (var reader = new BufferedReader(new InputStreamReader(resp.body(), StandardCharsets.UTF_8))) {
                    StringBuilder collected = new StringBuilder();
                    String line;
                    while ((line = reader.readLine()) != null) {
                        collected.append(line).append("\n");
                        if (collected.toString().contains("SALE_CREATED")) {
                            return collected.toString();
                        }
                    }
                    return collected.toString();
                }
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
        });

        // Dar unos ms para que la suscripción SSE quede registrada
        Thread.sleep(300);

        // Registrar venta como vendedor (Q15 x 4 = Q60.00)
        String salePayload = """
                {
                  "clientReference": "%s",
                  "routeId": "%s",
                  "customerId": "%s",
                  "items": [{"presentationId": "%s", "quantity": 4}],
                  "payments": [{"method": "CASH", "amount": 60.00}],
                  "location": {
                    "latitude": 14.6349,
                    "longitude": -90.5069,
                    "accuracyMeters": 5.0,
                    "capturedAt": "%s"
                  }
                }
                """.formatted(UUID.randomUUID(), routeId, customerId, presentationId, Instant.now());
        var saleResp = http.send(HttpRequest.newBuilder(URI.create(url("/api/sales")))
                .header("Authorization", "Bearer " + sellerToken)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(salePayload))
                .build(), HttpResponse.BodyHandlers.ofString());
        assertThat(saleResp.statusCode()).isEqualTo(201);

        String sseOutput = sseStreamFuture.get(10, TimeUnit.SECONDS);
        assertThat(sseOutput).contains("event:connected");
        assertThat(sseOutput).contains("event:dashboard-update");
        assertThat(sseOutput).contains("SALE_CREATED");

        // 6. Verificar agregación SQL en GET /api/dashboard/summary
        String today = gtToday.toString();
        var summaryResp = http.send(HttpRequest.newBuilder(URI.create(url("/api/dashboard/summary?from=" + today + "&to=" + today)))
                .header("Authorization", "Bearer " + adminToken)
                .GET().build(), HttpResponse.BodyHandlers.ofString());
        assertThat(summaryResp.statusCode()).isEqualTo(200);
        JsonNode summary = mapper.readTree(summaryResp.body());
        assertThat(summary.get("salesCount").asLong()).isEqualTo(1L);
        assertThat(new BigDecimal(summary.get("salesTotal").asString())).isEqualByComparingTo("60.00");
        assertThat(new BigDecimal(summary.get("totalUnits").asString())).isEqualByComparingTo("4");
        assertThat(summary.get("topSellers").get(0).get("sellerName").asString()).isEqualTo("Carlos Ruta");
        assertThat(summary.get("productMix").get(0).get("productName").asString()).isEqualTo("Garrafon 20L");
        assertThat(summary.get("routeSummaries").get(0).get("routeCode").asString()).isEqualTo("RUT-01");
        assertThat(new BigDecimal(summary.get("centralWarehouseValue").asString())).isEqualByComparingTo("1500.00");

        // 7. Verificar endpoints con N+1 corregidos y lectura limpia (/loads, /inventory/locations, /settlements)
        var loadsResp = http.send(HttpRequest.newBuilder(URI.create(url("/api/loads?activeOnly=true")))
                .header("Authorization", "Bearer " + adminToken)
                .GET().build(), HttpResponse.BodyHandlers.ofString());
        assertThat(loadsResp.statusCode()).isEqualTo(200);
        assertThat(mapper.readTree(loadsResp.body()).get(0).get("items")).hasSize(1);

        var invResp = http.send(HttpRequest.newBuilder(URI.create(url("/api/inventory/locations")))
                .header("Authorization", "Bearer " + adminToken)
                .GET().build(), HttpResponse.BodyHandlers.ofString());
        assertThat(invResp.statusCode()).isEqualTo(200);
        assertThat(mapper.readTree(invResp.body())).hasSize(2);

        var settResp = http.send(HttpRequest.newBuilder(URI.create(url("/api/settlements")))
                .header("Authorization", "Bearer " + adminToken)
                .GET().build(), HttpResponse.BodyHandlers.ofString());
        assertThat(settResp.statusCode()).isEqualTo(200);
    }

    private String login(String username, String password, String deviceName) throws Exception {
        return login(username, password, deviceName, null);
    }

    private String login(String username, String password, String deviceName, UUID knownDeviceId) throws Exception {
        String body = knownDeviceId == null
                ? """
                  {"username":"%s","password":"%s","deviceName":"%s"}
                  """.formatted(username, password, deviceName)
                : """
                  {"username":"%s","password":"%s","deviceName":"%s","deviceId":"%s"}
                  """.formatted(username, password, deviceName, knownDeviceId);
        var resp = http.send(HttpRequest.newBuilder(URI.create(url("/api/auth/login")))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build(), HttpResponse.BodyHandlers.ofString());
        assertThat(resp.statusCode()).isEqualTo(200);
        return mapper.readTree(resp.body()).get("accessToken").asString();
    }

    private String url(String path) {
        return "http://localhost:" + port + path;
    }
}
