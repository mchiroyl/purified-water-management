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
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class CustomerHousePhotoIntegrationTest {

    @Container
    @SuppressWarnings({"deprecation", "resource"})
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine");

    private static final String TEST_SECRET = Base64.getEncoder().encodeToString(
            "aguapura-photo-integration-secret-key-32-bytes".getBytes(StandardCharsets.UTF_8));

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
    void supportsUploadEtag304CleanupAndSellerFlag() throws Exception {
        String adminToken = login("admin", "BootstrapAdmin#2026!", "admin-pc", null);
        UUID adminId = jdbc.sql("SELECT id FROM app_user WHERE username='admin'").query(UUID.class).single();

        UUID sellerUserId = UUID.randomUUID();
        UUID sellerDeviceId = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO app_user(id, username, email, password_hash, status, must_change_password)
                VALUES (:id, 'vendedor_foto', 'vfoto@test.local', :hash, 'ACTIVE', false)
                """).param("id", sellerUserId).param("hash", passwordEncoder.encode("VendedorPass#2026!")).update();
        UUID sellerRoleId = jdbc.sql("SELECT id FROM role WHERE code='VENDEDOR'").query(UUID.class).single();
        jdbc.sql("INSERT INTO user_role(user_id, role_id) VALUES (:u, :r)").param("u", sellerUserId).param("r", sellerRoleId).update();
        jdbc.sql("INSERT INTO device(id, user_id, friendly_name, status) VALUES (:id, :u, 'Phone-Photo', 'ACTIVE')")
                .param("id", sellerDeviceId).param("u", sellerUserId).update();

        Long companyCount = jdbc.sql("SELECT count(*) FROM company_configuration").query(Long.class).single();
        if (companyCount == 0) {
            jdbc.sql("""
                    INSERT INTO company_configuration(id, commercial_name, legal_name, tax_id, address, currency_code, timezone, receipt_prefix, next_receipt_number, allow_seller_house_photo_registration)
                    VALUES (gen_random_uuid(), 'Agua Pura Test', 'Agua Pura S.A.', '123456-7', 'Zona 1', 'GTQ', 'America/Guatemala', 'REC', 1, false)
                    """).update();
        } else {
            jdbc.sql("UPDATE company_configuration SET allow_seller_house_photo_registration = false").update();
        }

        UUID customerId = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO customer(id, code, name, normalized_name, address_reference, customer_type, status, registration_state, created_by)
                VALUES (:id, 'CLI-F1', 'Casa Azul', 'casa azul', 'Zona 1', 'PERMANENT', 'ACTIVE', 'ACTIVE', :a)
                """).param("id", customerId).param("a", adminId).update();

        byte[] jpeg1 = new byte[]{(byte) 0xff, (byte) 0xd8, (byte) 0xff, (byte) 0xe0, 1, 2, 3, 4};
        byte[] jpeg2 = new byte[]{(byte) 0xff, (byte) 0xd8, (byte) 0xff, (byte) 0xe0, 9, 8, 7, 6};

        // 1. Vendedor bloqueado cuando allow_seller_house_photo_registration = false
        String sellerToken = login("vendedor_foto", "VendedorPass#2026!", "Phone-Photo", sellerDeviceId);
        var sellerBlockedResp = uploadMultipart(customerId, sellerToken, jpeg1);
        assertThat(sellerBlockedResp.statusCode()).isEqualTo(403);

        // 2. Admin sube primera foto -> 200 OK
        var upload1 = uploadMultipart(customerId, adminToken, jpeg1);
        assertThat(upload1.statusCode()).isEqualTo(200);
        String firstFileId = mapper.readTree(upload1.body()).get("housePhotoFileId").asString();

        // 3. Descarga autenticada -> 200 OK + ETag
        var get1 = http.send(HttpRequest.newBuilder(URI.create(url("/api/customers/" + customerId + "/house-photo")))
                .header("Authorization", "Bearer " + adminToken)
                .GET().build(), HttpResponse.BodyHandlers.ofByteArray());
        assertThat(get1.statusCode()).isEqualTo(200);
        assertThat(get1.body()).isEqualTo(jpeg1);
        String etag = get1.headers().firstValue("ETag").orElseThrow();

        // 4. Descarga condicional con If-None-Match -> 304 Not Modified (0 bytes)
        var get304 = http.send(HttpRequest.newBuilder(URI.create(url("/api/customers/" + customerId + "/house-photo")))
                .header("Authorization", "Bearer " + adminToken)
                .header("If-None-Match", etag)
                .GET().build(), HttpResponse.BodyHandlers.ofByteArray());
        assertThat(get304.statusCode()).isEqualTo(304);
        assertThat(get304.body()).isEmpty();

        // 5. Reemplazo por segunda foto marca el archivo anterior como DELETED
        var upload2 = uploadMultipart(customerId, adminToken, jpeg2);
        assertThat(upload2.statusCode()).isEqualTo(200);
        String oldStatus = jdbc.sql("SELECT status FROM file_object WHERE id = :id")
                .param("id", UUID.fromString(firstFileId)).query(String.class).single();
        assertThat(oldStatus).isEqualTo("DELETED");
    }

    private HttpResponse<String> uploadMultipart(UUID customerId, String token, byte[] content) throws Exception {
        String boundary = "----AguaPuraBoundary" + UUID.randomUUID();
        byte[] prefix = ("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"house.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n")
                .getBytes(StandardCharsets.UTF_8);
        byte[] suffix = ("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8);
        byte[] body = new byte[prefix.length + content.length + suffix.length];
        System.arraycopy(prefix, 0, body, 0, prefix.length);
        System.arraycopy(content, 0, body, prefix.length, content.length);
        System.arraycopy(suffix, 0, body, prefix.length + content.length, suffix.length);

        return http.send(HttpRequest.newBuilder(URI.create(url("/api/customers/" + customerId + "/house-photo")))
                .header("Authorization", "Bearer " + token)
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                .build(), HttpResponse.BodyHandlers.ofString());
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
