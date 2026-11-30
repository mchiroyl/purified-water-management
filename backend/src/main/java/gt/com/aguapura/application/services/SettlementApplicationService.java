package gt.com.aguapura.application.services;

import gt.com.aguapura.application.dto.settlement.CashDeliveryRequest;
import gt.com.aguapura.application.dto.settlement.SettlementResponse;
import gt.com.aguapura.application.events.DashboardUpdateEvent;
import gt.com.aguapura.application.ports.SettlementPort;
import gt.com.aguapura.domain.exceptions.BusinessException;
import gt.com.aguapura.domain.exceptions.ErrorCategory;
import gt.com.aguapura.domain.settlement.SettlementCalculator;
import gt.com.aguapura.domain.settlement.SettlementClosePolicy;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Service
public class SettlementApplicationService {
    private final SettlementPort persistence;
    private final ItineraryApplicationService itineraryService;

    @Autowired(required = false)
    private ApplicationEventPublisher events;

    @org.springframework.beans.factory.annotation.Autowired
    public SettlementApplicationService(SettlementPort persistence,
                                        @org.springframework.beans.factory.annotation.Autowired(required = false) ItineraryApplicationService itineraryService) {
        this.persistence = persistence;
        this.itineraryService = itineraryService;
    }

    public SettlementApplicationService(SettlementPort persistence) {
        this(persistence, null);
    }

    @Transactional
    public SettlementResponse calculate(UUID loadId, int pendingLocalOperations, UUID actorId,
                                        boolean restrictedToSeller) {
        authorize(loadId, actorId, restrictedToSeller);
        var source = persistence.loadSource(loadId);
        var blockers = new ArrayList<>(source.blockers());
        if (pendingLocalOperations > 0) blockers.add("LOCAL_OUTBOX:" + pendingLocalOperations);
        var items = source.products().stream().map(row -> {
            var result = SettlementCalculator.calculateProduct(row.loadedUnits(), row.soldUnits(),
                    row.returnedGoodUnits(), row.approvedWasteUnits());
            return new SettlementPort.NewItem(UUID.randomUUID(), row, result.physicalDifference());
        }).toList();
        var physicalDifference = items.stream().map(row -> row.physicalDifference().abs())
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        var monetaryDifference = SettlementCalculator.calculateFinancial(source.financial().expectedCash(),
                source.financial().deliveredCash()).monetaryDifference();
        String status = !blockers.isEmpty() ? "PENDING"
                : physicalDifference.signum() == 0 && monetaryDifference.signum() == 0
                ? "BALANCED" : "WITH_DIFFERENCE";
        var saved = response(persistence.saveCalculation(new SettlementPort.NewCalculation(UUID.randomUUID(),
                source, status, monetaryDifference, physicalDifference, List.copyOf(blockers), items)));
        publishSettlementEvent();
        return saved;
    }

    @Transactional
    public SettlementResponse close(UUID loadId, int pendingLocalOperations, String notes,
                                    UUID actorId, UUID deviceId, String role) {
        var source = persistence.loadSource(loadId);
        var calculated = calculate(loadId, pendingLocalOperations, actorId, false);
        SettlementClosePolicy.validate(source.loadStatus(), role, pendingLocalOperations,
                calculated.blockingReasons().stream().filter(reason -> !reason.startsWith("LOCAL_OUTBOX:"))
                        .toList(), notes);
        var closed = response(persistence.close(loadId, actorId, deviceId, notes.trim()));
        if (itineraryService != null) {
            try {
                itineraryService.closeItineraryOnSettlement(loadId);
            } catch (Exception ignored) {
                // Non-blocking auto-closure to ensure settlement close completes
            }
        }
        publishSettlementEvent();
        return closed;
    }

    @Transactional
    public SettlementResponse addCashDelivery(UUID loadId, CashDeliveryRequest request,
                                              UUID actorId, UUID deviceId) {
        var source = persistence.loadSource(loadId);
        if ("STARTED".equals(source.loadStatus())) {
            persistence.addCashDelivery(loadId, actorId, deviceId, request.amount(), request.notes().trim());
            return calculate(loadId, 0, actorId, false);
        } else {
            persistence.addCashDelivery(loadId, actorId, deviceId, request.amount(), request.notes().trim());
            persistence.reconcileClosedSettlementCash(loadId);
            publishSettlementEvent();
            return response(persistence.findSettlementByRouteLoadId(loadId));
        }
    }

    @Transactional
    public SettlementResponse deleteCashDelivery(UUID loadId, UUID deliveryId, UUID actorId) {
        var source = persistence.loadSource(loadId);
        persistence.deleteCashDelivery(loadId, deliveryId);
        if ("STARTED".equals(source.loadStatus())) {
            return calculate(loadId, 0, actorId, false);
        } else {
            persistence.reconcileClosedSettlementCash(loadId);
            publishSettlementEvent();
            return response(persistence.findSettlementByRouteLoadId(loadId));
        }
    }

    private void publishSettlementEvent() {
        if (events != null) {
            events.publishEvent(DashboardUpdateEvent.of("SETTLEMENT_UPDATED", "dashboard", "settlements", "loads"));
        }
    }

    @Transactional(readOnly = true)
    public List<SettlementResponse> findAll(UUID actorId, boolean restrictedToSeller) {
        return findAll(actorId, restrictedToSeller, Optional.empty(), Optional.empty());
    }

    @Transactional(readOnly = true)
    public List<SettlementResponse> findAll(UUID actorId, boolean restrictedToSeller,
                                            Optional<LocalDate> from, Optional<LocalDate> to) {
        return persistence.findAll(restrictedToSeller ? Optional.of(actorId) : Optional.empty(), from, to)
                .stream().map(this::response).toList();
    }

    private void authorize(UUID loadId, UUID actorId, boolean restrictedToSeller) {
        if (restrictedToSeller && !persistence.sellerOwnsLoad(actorId, loadId)) {
            throw new BusinessException("SETTLEMENT_LOAD_FORBIDDEN",
                    "El vendedor solo puede consultar su propia liquidación.", ErrorCategory.FORBIDDEN);
        }
    }

    private SettlementResponse response(SettlementPort.SettlementView item) {
        var details = item.items().stream().map(row -> new SettlementResponse.Item(row.id(), row.productId(),
                row.productCode(), row.productName(), row.loadedUnits(), row.soldUnits(),
                row.returnedGoodUnits(), row.customerReturnUnits(), row.approvedWasteUnits(),
                row.physicalDifference())).toList();
        var deliveries = item.cashDeliveries().stream().map(row -> new SettlementResponse.CashDelivery(
                row.id(), row.amount(), row.deliveredByUsername(), row.receivedByUsername(), row.notes(),
                row.deliveredAt())).toList();
        var salesByPrice = item.salesByPrice().stream().map(row -> new SettlementResponse.SalePriceBreakdown(
                row.productId(), row.productCode(), row.productName(), row.presentationName(),
                row.unitPrice(), row.quantitySold(), row.totalAmount())).toList();
        return new SettlementResponse(item.id(), item.routeLoadId(), item.loadNumber(), item.routeId(),
                item.routeCode(), item.routeName(), item.sellerName(), item.loadStatus(), item.status(),
                item.salesTotal(), item.salesCash(), item.creditCollectionsCash(), item.expectedCash(),
                item.deliveredCash(), item.verifiedTransfers(), item.appliedCredit(), item.monetaryDifference(),
                item.physicalDifferenceTotal(), item.blockingReasons(), item.calculatedAt(), item.closedBy(),
                item.closedByUsername(), item.closedAt(), item.closeNotes(), details, deliveries, salesByPrice);
    }
}
