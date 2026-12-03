package gt.com.aguapura.presentation.controllers;

import gt.com.aguapura.application.dto.route.AssignCustomerRouteRequest;
import gt.com.aguapura.application.dto.route.CreateCustomerRequest;
import gt.com.aguapura.application.dto.route.CustomerResponse;
import gt.com.aguapura.application.dto.route.RouteResponse;
import gt.com.aguapura.application.dto.route.UpdateCustomerRequest;
import gt.com.aguapura.application.dto.customer.CreateOccasionalCustomerRequest;
import gt.com.aguapura.application.dto.customer.ProvisionalReviewResponse;
import gt.com.aguapura.application.dto.customer.RegistrationDecisionRequest;
import gt.com.aguapura.application.services.CustomerRouteApplicationService;
import gt.com.aguapura.application.services.CompanyConfigurationApplicationService;
import gt.com.aguapura.application.services.ProvisionalCustomerApplicationService;
import gt.com.aguapura.application.services.AuditApplicationService;
import gt.com.aguapura.domain.exceptions.BusinessException;
import gt.com.aguapura.domain.exceptions.ErrorCategory;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/customers")
public class CustomerController {
    private final CustomerRouteApplicationService service;
    private final ProvisionalCustomerApplicationService provisionalCustomers;
    private final AuditApplicationService audit;
    private final CompanyConfigurationApplicationService companyService;

    public CustomerController(CustomerRouteApplicationService service,
                              ProvisionalCustomerApplicationService provisionalCustomers,
                              AuditApplicationService audit,
                              CompanyConfigurationApplicationService companyService) {
        this.service = service;
        this.provisionalCustomers = provisionalCustomers;
        this.audit = audit;
        this.companyService = companyService;
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('ADMINISTRADOR','SUPERVISOR','VENDEDOR')")
    public List<CustomerResponse> findAll(@AuthenticationPrincipal Jwt jwt) {
        return service.findCustomers(actor(jwt), sellerOnly(jwt));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @PreAuthorize("hasRole('ADMINISTRADOR')")
    public CustomerResponse create(@Valid @RequestBody CreateCustomerRequest request,
                                   @AuthenticationPrincipal Jwt jwt) {
        return service.createCustomer(request, actor(jwt));
    }

    @PutMapping("/{id}")
    @PreAuthorize("hasRole('ADMINISTRADOR')")
    public CustomerResponse update(@PathVariable UUID id,
                                   @Valid @RequestBody UpdateCustomerRequest request,
                                   @AuthenticationPrincipal Jwt jwt) {
        var result = service.updateCustomer(id, request, actor(jwt));
        audit.record(actor(jwt), device(jwt), "UPDATE_CUSTOMER", "CUSTOMER", id, Map.of(),
                Map.of("name", result.name(),
                        "status", result.status() != null ? result.status() : "ACTIVE",
                        "creditAllowed", result.creditAllowed(),
                        "creditLimit", result.creditLimit() != null ? result.creditLimit() : java.math.BigDecimal.ZERO));
        return result;
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @PreAuthorize("hasRole('ADMINISTRADOR')")
    public void delete(@PathVariable UUID id, @AuthenticationPrincipal Jwt jwt) {
        service.deleteCustomer(id, actor(jwt));
        audit.record(actor(jwt), device(jwt), "DELETE_CUSTOMER", "CUSTOMER", id, Map.of(),
                Map.of("deleted", true));
    }

    @PostMapping("/occasional")
    @ResponseStatus(HttpStatus.CREATED)
    @PreAuthorize("hasAnyRole('ADMINISTRADOR','VENDEDOR')")
    public CustomerResponse createOccasional(@Valid @RequestBody CreateOccasionalCustomerRequest request,
                                             @AuthenticationPrincipal Jwt jwt) {
        return provisionalCustomers.createOccasional(request, actor(jwt), device(jwt), sellerOnly(jwt));
    }

    @GetMapping("/provisional-reviews")
    @PreAuthorize("hasAnyRole('ADMINISTRADOR','SUPERVISOR')")
    public List<ProvisionalReviewResponse> findProvisionalReviews() {
        return provisionalCustomers.findPendingReviews();
    }

    @PostMapping("/{id}/registration-decision")
    @PreAuthorize("hasAnyRole('ADMINISTRADOR','SUPERVISOR')")
    public CustomerResponse decideRegistration(@PathVariable UUID id,
                                               @Valid @RequestBody RegistrationDecisionRequest request,
                                               @AuthenticationPrincipal Jwt jwt) {
        var result = provisionalCustomers.decideRegistration(id, request, actor(jwt));
        if ("MERGED".equalsIgnoreCase(request.decision())) {
            audit.record(actor(jwt), device(jwt), "CUSTOMER_MERGE", "CUSTOMER", id, Map.of(),
                    Map.of("targetCustomerId", request.targetCustomerId(), "registrationState", result.registrationState()));
        } else {
            audit.record(actor(jwt), device(jwt), "CUSTOMER_REGISTRATION_DECISION", "CUSTOMER", id, Map.of(),
                    Map.of("decision", request.decision(), "registrationState", result.registrationState()));
        }
        return result;
    }

    @PostMapping("/{id}/route-assignment")
    @PreAuthorize("hasRole('ADMINISTRADOR')")
    public RouteResponse assignRoute(@PathVariable UUID id, @Valid @RequestBody AssignCustomerRouteRequest request,
                                     @AuthenticationPrincipal Jwt jwt) {
        return service.assignCustomerRoute(id, request, actor(jwt));
    }

    @PostMapping(value = "/{id}/house-photo", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("hasAnyRole('ADMINISTRADOR','VENDEDOR')")
    public CustomerResponse uploadHousePhoto(@PathVariable UUID id,
                                             @RequestPart("file") MultipartFile file,
                                             @AuthenticationPrincipal Jwt jwt) throws IOException {
        if (sellerOnly(jwt)) {
            var companyConfig = companyService.get();
            if (!companyConfig.allowSellerHousePhotoRegistration()) {
                throw new BusinessException("PHOTO_REGISTRATION_DISABLED",
                        "El registro temporal de fotos de fachada por parte de vendedores está deshabilitado.",
                        ErrorCategory.FORBIDDEN);
            }
        }
        var result = service.uploadHousePhoto(id, file.getOriginalFilename(), file.getContentType(),
                file.getBytes(), actor(jwt));
        audit.record(actor(jwt), device(jwt), "UPDATE_CUSTOMER_HOUSE_PHOTO", "CUSTOMER", id, Map.of(),
                Map.of("housePhotoFileId", result.housePhotoFileId() != null ? result.housePhotoFileId().toString() : ""));
        return result;
    }

    @GetMapping("/{id}/house-photo")
    @PreAuthorize("hasAnyRole('ADMINISTRADOR','SUPERVISOR','VENDEDOR','BODEGA')")
    public ResponseEntity<byte[]> getHousePhoto(
            @PathVariable UUID id,
            @RequestHeader(value = "If-None-Match", required = false) String ifNoneMatch) {
        var cacheControl = CacheControl.maxAge(java.time.Duration.ofDays(7)).cachePrivate();
        if (ifNoneMatch != null && !ifNoneMatch.isBlank()) {
            var metaOpt = service.findHousePhotoMeta(id);
            if (metaOpt.isPresent()) {
                var meta = metaOpt.get();
                String etagValue = meta.sha256() != null && !meta.sha256().isBlank()
                        ? meta.sha256()
                        : meta.fileId().toString();
                String quotedEtag = "\"" + etagValue + "\"";
                if (ifNoneMatch.equals(quotedEtag) || ifNoneMatch.equals(etagValue)) {
                    return ResponseEntity.status(HttpStatus.NOT_MODIFIED)
                            .eTag(etagValue)
                            .cacheControl(cacheControl)
                            .build();
                }
            }
        }
        var photo = service.getHousePhoto(id);
        String etagValue = photo.sha256() != null && !photo.sha256().isBlank()
                ? photo.sha256()
                : photo.fileId().toString();
        String quotedEtag = "\"" + etagValue + "\"";
        if (ifNoneMatch != null && (ifNoneMatch.equals(quotedEtag) || ifNoneMatch.equals(etagValue))) {
            return ResponseEntity.status(HttpStatus.NOT_MODIFIED)
                    .eTag(etagValue)
                    .cacheControl(cacheControl)
                    .build();
        }
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(photo.mediaType()))
                .cacheControl(cacheControl)
                .eTag(etagValue)
                .body(photo.content());
    }

    @DeleteMapping("/{id}/house-photo")
    @PreAuthorize("hasRole('ADMINISTRADOR')")
    public CustomerResponse deleteHousePhoto(@PathVariable UUID id,
                                             @AuthenticationPrincipal Jwt jwt) {
        var result = service.deleteHousePhoto(id, actor(jwt));
        audit.record(actor(jwt), device(jwt), "DELETE_CUSTOMER_HOUSE_PHOTO", "CUSTOMER", id, Map.of(),
                Map.of("deleted", true));
        return result;
    }

    private UUID actor(Jwt jwt) { return UUID.fromString(jwt.getClaimAsString("userId")); }
    private UUID device(Jwt jwt) { return UUID.fromString(jwt.getClaimAsString("deviceId")); }
    private boolean sellerOnly(Jwt jwt) {
        var roles = jwt.getClaimAsStringList("roles");
        return roles.contains("VENDEDOR") && roles.stream().noneMatch(role ->
                role.equals("ADMINISTRADOR") || role.equals("SUPERVISOR"));
    }
}
