package gt.com.aguapura.application.services;

import gt.com.aguapura.application.dto.pricing.PriceDecisionResponse;
import gt.com.aguapura.application.dto.pricing.ResolvePriceRequest;
import gt.com.aguapura.application.dto.sales.CreateSaleRequest;
import gt.com.aguapura.application.dto.sales.SaleLocationResponse;
import gt.com.aguapura.application.dto.sales.SaleResponse;
import gt.com.aguapura.application.events.DashboardUpdateEvent;
import gt.com.aguapura.application.ports.RouteTrackingPort;
import gt.com.aguapura.application.ports.SalesPort;
import gt.com.aguapura.domain.exceptions.BusinessException;
import gt.com.aguapura.domain.exceptions.ErrorCategory;
import gt.com.aguapura.domain.payments.PaymentPolicy;
import gt.com.aguapura.domain.sales.SaleLineCalculator;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

@Service
public class SalesApplicationService {
    private final SalesPort persistence;
    private final PricingApplicationService pricing;
    private final InventoryApplicationService inventory;
    private final AuditApplicationService audit;
    private final RouteTrackingPort tracking;
    private final gt.com.aguapura.application.ports.ItineraryPort itinerary;

    @Autowired(required = false)
    private ApplicationEventPublisher events;

    @Autowired
    public SalesApplicationService(SalesPort persistence, PricingApplicationService pricing,
                                   InventoryApplicationService inventory, AuditApplicationService audit,
                                   RouteTrackingPort tracking,
                                   gt.com.aguapura.application.ports.ItineraryPort itinerary) {
        this.persistence = persistence;
        this.pricing = pricing;
        this.inventory = inventory;
        this.audit = audit;
        this.tracking = tracking;
        this.itinerary = itinerary;
    }

    public SalesApplicationService(SalesPort persistence, PricingApplicationService pricing,
                                   InventoryApplicationService inventory, AuditApplicationService audit,
                                   RouteTrackingPort tracking) {
        this(persistence, pricing, inventory, audit, tracking, null);
    }

    @Transactional
    public SaleResponse create(CreateSaleRequest request, UUID actorId, UUID deviceId, boolean restrictedToSeller) {
        boolean isDirectOffice = "DIRECT_OFFICE".equalsIgnoreCase(request.originType());
        if (isDirectOffice && restrictedToSeller) {
            throw forbidden("SALE_ORIGIN_FORBIDDEN", "Los vendedores en ruta no pueden registrar ventas de mostrador.");
        }

        SalesPort.SaleContext context;
        if (isDirectOffice) {
            context = persistence.findDirectOfficeSaleContext(request.customerId(), request.warehouseLocationId())
                    .orElseThrow(() -> validation("SALE_OFFICE_CONTEXT_INVALID",
                            "No se encontró una bodega de inventario activa o el cliente no es válido."));
        } else {
            if (request.routeId() == null) {
                throw validation("SALE_ROUTE_REQUIRED", "La venta en ruta requiere especificar la ruta.");
            }
            context = persistence.findSaleContext(request.routeId(), request.customerId()).orElseThrow(() -> {
                if (persistence.findStartedRouteLoadId(request.routeId()).isEmpty()) {
                    return validation("ROUTE_LOAD_NOT_STARTED",
                            "No hay una carga de inventario activa para esta ruta. Debe confirmar la recepción de su carga en 'Mi Carga' antes de poder registrar ventas.");
                }
                if (persistence.findCustomerInRoute(request.customerId(), request.routeId()).isEmpty()) {
                    return validation("CUSTOMER_NOT_IN_ROUTE",
                            "El cliente seleccionado no está asignado a la ruta activa o no se encuentra activo.");
                }
                if (restrictedToSeller && !persistence.sellerAssignedToRoute(actorId, request.routeId())) {
                    return forbidden("SALE_ROUTE_FORBIDDEN",
                            "El vendedor no está asignado a la ruta seleccionada para la fecha actual.");
                }
                return validation("SALE_CONTEXT_INVALID", "La ruta, el cliente o el inventario de ruta no son válidos.");
            });
            if (restrictedToSeller && !persistence.sellerAssignedToRoute(actorId, request.routeId())) {
                throw forbidden("SALE_ROUTE_FORBIDDEN", "El vendedor no está asignado a la ruta seleccionada.");
            }
        }

        UUID effectiveRouteLoadId = context.routeLoadId();
        if (!isDirectOffice && request.routeLoadId() != null) {
            if (restrictedToSeller) {
                throw forbidden("SALE_CUSTOM_LOAD_FORBIDDEN", "El vendedor no puede especificar una carga distinta a la activa.");
            }
            if (!persistence.isLoadStarted(request.routeLoadId())) {
                throw validation("SALE_LOAD_NOT_STARTED", "La carga especificada no se encuentra en estado iniciado.");
            }
            effectiveRouteLoadId = request.routeLoadId();
        }

        Instant effectiveCreatedAt = null;
        if (request.occurredAt() != null) {
            if (restrictedToSeller) {
                throw forbidden("SALE_RETROACTIVE_FORBIDDEN", "El vendedor no puede registrar ventas con fecha retroactiva.");
            }
            effectiveCreatedAt = request.occurredAt();
        }

        var seenPresentations = new HashSet<UUID>();
        var items = new ArrayList<SalesPort.NewSaleItem>();
        BigDecimal subtotal = BigDecimal.ZERO;
        for (var requested : request.items()) {
            if (!seenPresentations.add(requested.presentationId())) {
                throw validation("SALE_DUPLICATE_PRESENTATION", "Una presentación no puede repetirse en la venta.");
            }
            var presentation = persistence.findActivePresentation(requested.presentationId()).orElseThrow(() ->
                    validation("SALE_PRESENTATION_NOT_FOUND", "No se encontró la presentación activa."));
            var preliminary = SaleLineCalculator.calculate(requested.quantity(), presentation.conversionFactor(),
                    BigDecimal.ZERO);
            final var price = resolvePrice(request.customerId(), requested.presentationId(),
                    preliminary.quantityBaseUnits());
            var calculated = SaleLineCalculator.calculate(requested.quantity(), presentation.conversionFactor(),
                    price.unitPrice());
            subtotal = subtotal.add(calculated.lineTotal());
            items.add(new SalesPort.NewSaleItem(UUID.randomUUID(), presentation.productId(),
                    presentation.presentationId(), requested.quantity(), calculated.quantityBaseUnits(),
                    price.unitPrice(), calculated.lineTotal(), price.source(), price.priceVersionId(),
                    price.priceTierId(), price.specialPriceId()));
        }
        subtotal = subtotal.setScale(2, RoundingMode.HALF_UP);
        var requestedPayments = request.payments().stream().map(payment -> new PaymentPolicy.Request(
                payment.method(), payment.amount(), payment.reference(), payment.bank(), payment.evidenceReference()))
                .toList();
        var allocations = PaymentPolicy.allocate(subtotal, requestedPayments);
        BigDecimal creditAmount = allocations.stream().filter(payment -> "CREDIT".equals(payment.method()))
                .map(PaymentPolicy.Allocation::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        PaymentPolicy.validateCredit(context.customerType(), context.creditAllowed(), context.creditLimit(),
                context.currentBalance(), creditAmount);
        var payments = allocations.stream().map(payment -> new SalesPort.NewPayment(UUID.randomUUID(),
                payment.method(), payment.amount(), payment.status(), payment.reference(), payment.bank(),
                payment.evidenceReference())).toList();
        UUID saleId = UUID.randomUUID();
        String originType = isDirectOffice ? "DIRECT_OFFICE" : "ROUTE";
        var sale = persistence.createSale(new SalesPort.NewSale(saleId, request.clientReference(), originType,
                isDirectOffice ? null : request.routeId(), isDirectOffice ? null : effectiveRouteLoadId,
                context.inventoryLocationId(), context.sellerId(), request.customerId(), subtotal, subtotal,
                actorId, deviceId, effectiveCreatedAt, items, payments));

        var location = request.location();
        if (!isDirectOffice && location != null && effectiveRouteLoadId != null && request.routeId() != null) {
            tracking.recordSale(effectiveRouteLoadId, request.routeId(), saleId, new RouteTrackingPort.GeoLocation(
                    location.latitude(), location.longitude(), location.accuracyMeters(), location.capturedAt()),
                    actorId, deviceId);
        }

        if (!isDirectOffice && itinerary != null && request.routeId() != null) {
            itinerary.findActiveItineraryByRouteId(request.routeId()).ifPresent(activeRun -> {
                BigDecimal obsLat = location != null ? location.latitude() : null;
                BigDecimal obsLon = location != null ? location.longitude() : null;
                BigDecimal obsAcc = location != null ? location.accuracyMeters() : null;
                BigDecimal distDev = null;
                boolean mismatch = false;

                if (location != null) {
                    var targetStop = activeRun.stops().stream()
                            .filter(s -> s.customerId().equals(request.customerId())).findFirst();
                    if (targetStop.isPresent()) {
                        var target = targetStop.get();
                        if (target.targetLatitude() != null && target.targetLongitude() != null &&
                                target.targetLatitude().compareTo(BigDecimal.ZERO) != 0) {
                            double dMeters = haversineMeters(
                                     location.latitude().doubleValue(), location.longitude().doubleValue(),
                                    target.targetLatitude().doubleValue(), target.targetLongitude().doubleValue());
                            distDev = BigDecimal.valueOf(dMeters).setScale(2, RoundingMode.HALF_UP);
                            if (dMeters > 500.0) {
                                mismatch = true;
                                audit.record(actorId, deviceId, "LOCATION_MISMATCH_SUSPICIOUS", "SALE",
                                        saleId, Map.of(), Map.of("deviationMeters", distDev, "customerId", request.customerId()));
                            }
                        }
                    }
                }

                itinerary.recordStopSale(activeRun.id(), request.customerId(), saleId,
                        obsLat, obsLon, obsAcc, distDev, mismatch);
            });
        }
        if (!isDirectOffice && location != null && location.latitude() != null && location.longitude() != null && itinerary != null) {
            itinerary.ensureCustomerFirstConfirmedLocation(request.customerId(), saleId,
                    location.latitude(), location.longitude(), location.accuracyMeters(), actorId);
        }
        items.stream().sorted((left, right) -> left.productId().compareTo(right.productId())).forEach(item ->
                inventory.consume(context.inventoryLocationId(), item.productId(), item.quantityBaseUnits(),
                        "SALE_OUT", (isDirectOffice ? "Venta Mostrador " : "Venta ") + sale.documentNumber(),
                        "SALE", saleId, actorId, deviceId));
        var result = response(sale);
        audit.record(actorId, deviceId, "CREATE_SALE", "SALE", result.id(), Map.of(),
                Map.of("documentNumber", result.documentNumber(), "originType", originType,
                        "routeId", result.routeId() != null ? result.routeId().toString() : "MOSTRADOR",
                        "customerId", result.customerId().toString(), "total", result.total().toString(),
                        "currencyCode", result.currencyCode(), "status", result.status(),
                        "retroactive", effectiveCreatedAt != null));
        if (events != null) {
            events.publishEvent(DashboardUpdateEvent.of("SALE_CREATED", "dashboard", "sales", "inventory", "loads"));
        }
        return result;
    }

    @Transactional
    public gt.com.aguapura.application.dto.sales.NoPurchaseVisitResponse registerNoPurchaseVisit(
            gt.com.aguapura.application.dto.sales.NoPurchaseVisitRequest request,
            UUID actorId, UUID deviceId, boolean restrictedToSeller) {

        // 1. Vendor must be assigned to the route (security guard)
        if (restrictedToSeller && !persistence.sellerAssignedToRoute(actorId, request.routeId())) {
            throw forbidden("VISIT_ROUTE_FORBIDDEN", "El vendedor no está asignado a la ruta seleccionada.");
        }

        // 2. Verify the customer exists and is active in that route
        var customer = persistence.findCustomerInRoute(request.customerId(), request.routeId())
                .orElseThrow(() -> validation("VISIT_CUSTOMER_NOT_FOUND",
                        "El cliente no está activo en esta ruta."));

        // 3. Verify there is an active route load in progress
        UUID routeLoadId = persistence.findStartedRouteLoadId(request.routeId())
                .orElseThrow(() -> validation("VISIT_ROUTE_NOT_STARTED",
                        "No hay un recorrido iniciado para esta ruta. Inicie la carga antes de registrar visitas."));

        // 4. Build the combined note (reason label + optional freetext)
        String reasonLabel = switch (request.visitReason()) {
            case "NO_ESTABA" -> "Cliente no estaba";
            case "NO_NECESITABA" -> "No necesitaba";
            default -> "Otro motivo";
        };
        String fullNote = (request.visitNote() != null && !request.visitNote().isBlank())
                ? reasonLabel + ": " + request.visitNote().trim()
                : reasonLabel;

        // 5. Record the GPS point if available
        var loc = request.location();
        if (loc != null) {
            tracking.recordNoPurchaseVisit(routeLoadId, request.routeId(), request.customerId(),
                    fullNote, new RouteTrackingPort.GeoLocation(
                            loc.latitude(), loc.longitude(), loc.accuracyMeters(), loc.capturedAt()),
                    actorId, deviceId);
        }

        // 6. Complete the stop in the daily itinerary run if active
        if (itinerary != null) {
            itinerary.findActiveItineraryByRouteId(request.routeId()).ifPresent(activeRun -> {
                BigDecimal obsLat = loc != null ? loc.latitude() : null;
                BigDecimal obsLon = loc != null ? loc.longitude() : null;
                BigDecimal obsAcc = loc != null ? loc.accuracyMeters() : null;
                itinerary.recordStopNoPurchaseVisit(activeRun.id(), request.customerId(), request.visitReason(), fullNote, obsLat, obsLon, obsAcc);
            });
        }

        audit.record(actorId, deviceId, "RECORD_NO_PURCHASE_VISIT", "ROUTE", request.routeId(), Map.of(),
                Map.of("customerId", request.customerId(), "customerName", customer.customerName(),
                        "visitReason", request.visitReason(), "fullNote", fullNote));

        if (events != null) {
            events.publishEvent(DashboardUpdateEvent.of("VISIT_RECORDED", "dashboard"));
        }

        return new gt.com.aguapura.application.dto.sales.NoPurchaseVisitResponse(
                customer.customerName(),
                request.visitReason(),
                fullNote
        );
    }

    @Transactional(readOnly = true)
    public List<SaleResponse> findSales(UUID actorId, boolean restrictedToSeller) {
        return findSales(actorId, restrictedToSeller, Optional.empty(), Optional.empty(), Optional.empty());
    }

    @Transactional(readOnly = true)
    public List<SaleResponse> findSales(UUID actorId, boolean restrictedToSeller,
                                        Optional<Instant> fromInclusive, Optional<Instant> toExclusive,
                                        Optional<Integer> limit) {
        return persistence.findSales(restrictedToSeller ? Optional.of(actorId) : Optional.empty(),
                        fromInclusive, toExclusive, limit)
                .stream().map(this::response).toList();
    }

    @Transactional(readOnly = true)
    public SaleResponse findSale(UUID id, UUID actorId, boolean restrictedToSeller) {
        return persistence.findSale(id, restrictedToSeller ? Optional.of(actorId) : Optional.empty())
                .map(this::response).orElseThrow(() -> new BusinessException("SALE_NOT_FOUND",
                        "No se encontró la venta solicitada.", ErrorCategory.NOT_FOUND));
    }

    @Transactional(readOnly = true)
    public SaleLocationResponse findSaleLocation(UUID saleId) {
        // First verify the sale exists
        persistence.findSale(saleId, Optional.empty())
                .orElseThrow(() -> new BusinessException("SALE_NOT_FOUND",
                        "No se encontró la venta solicitada.", ErrorCategory.NOT_FOUND));

        // Delegate to tracking port to find the GPS point captured for this sale
        return tracking.findSaleLocation(saleId)
                .map(point -> new SaleLocationResponse(
                        point.latitude(),
                        point.longitude(),
                        point.accuracyMeters(),
                        point.capturedAt(),
                        point.persistedAt()
                ))
                .orElseThrow(() -> new BusinessException("SALE_LOCATION_NOT_FOUND",
                        "No se encontró registro de ubicación GPS para esta venta.", ErrorCategory.NOT_FOUND));
    }

    private PriceDecisionResponse resolvePrice(UUID customerId, UUID presentationId,
                                                BigDecimal quantityBaseUnits) {
        return pricing.resolve(new ResolvePriceRequest(customerId, presentationId, quantityBaseUnits, Instant.now()));
    }

    private SaleResponse response(SalesPort.SaleView item) {
        var items = item.items().stream().map(row -> new SaleResponse.ItemResponse(row.id(), row.productId(),
                row.productCode(), row.productName(), row.presentationId(), row.presentationCode(),
                row.presentationName(), row.presentationQuantity(), row.quantityBaseUnits(), row.unitPrice(),
                row.lineTotal(), row.priceSource(), row.priceVersionId(), row.priceTierId(), row.specialPriceId()))
                .toList();
        var payments = item.payments().stream().map(row -> new SaleResponse.PaymentResponse(row.id(), row.method(),
                row.amount(), row.status(), row.reference(), row.bank(), row.evidenceReference(), row.registeredBy(),
                row.registeredByUsername(), row.verifiedBy(), row.verifiedByUsername(), row.verifiedAt(),
                row.rejectionReason(), row.createdAt())).toList();
        BigDecimal verified = paymentTotal(item, "CONFIRMED", "VERIFIED");
        BigDecimal pending = paymentTotal(item, "PENDING_VERIFICATION");
        BigDecimal rejected = paymentTotal(item, "REJECTED");
        BigDecimal credit = paymentTotal(item, "APPLIED");
        return new SaleResponse(item.id(), item.clientReference(), item.documentNumber(), item.routeId(),
                item.routeCode(), item.routeName(), item.sellerId(), item.sellerName(), item.customerId(),
                item.customerCode(), item.customerName(), item.status(), item.subtotal(), item.total(),
                item.currencyCode(), item.companyName(), item.companyTaxId(), item.companyAddress(),
                item.documentLegend(), item.createdBy(), item.createdByUsername(), item.deviceId(),
                item.createdAt(), items, payments, verified, pending, rejected, credit, item.originType());
    }

    private BigDecimal paymentTotal(SalesPort.SaleView sale, String... statuses) {
        var accepted = Set.of(statuses);
        return sale.payments().stream().filter(payment -> accepted.contains(payment.status()))
                .map(SalesPort.PaymentView::amount).reduce(BigDecimal.ZERO, BigDecimal::add)
                .setScale(2, RoundingMode.HALF_UP);
    }

    private BusinessException validation(String code, String message) {
        return new BusinessException(code, message, ErrorCategory.VALIDATION);
    }

    private BusinessException forbidden(String code, String message) {
        return new BusinessException(code, message, ErrorCategory.FORBIDDEN);
    }

    private static double haversineMeters(double lat1, double lon1, double lat2, double lon2) {
        final double R = 6371000.0;
        double dLat = Math.toRadians(lat2 - lat1);
        double dLon = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
                * Math.sin(dLon / 2) * Math.sin(dLon / 2);
        double c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return R * c;
    }
}
