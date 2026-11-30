package gt.com.aguapura.application.ports;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public interface DashboardPort {
    Metrics load(Instant startInclusive, Instant endExclusive, LocalDate operationalDate,
                 UUID actorId, boolean restrictedToSeller);

    default SummaryMetrics loadSummary(Instant periodStart, Instant periodEnd, LocalDate fromDate, LocalDate toDate,
                                       Instant todayStart, Instant todayEnd, LocalDate operationalDate,
                                       String timezone, UUID actorId, boolean restrictedToSeller) {
        throw new UnsupportedOperationException("loadSummary not implemented");
    }

    record Metrics(BigDecimal salesToday, BigDecimal expectedCash, BigDecimal deliveredCash,
                   BigDecimal transfers, BigDecimal credit, BigDecimal monetaryDifferences,
                   BigDecimal inventoryDifferences, BigDecimal approvedWasteUnits,
                   long pendingWastes, long provisionalCustomers, long pendingTransfers,
                   long activeRoutes, long completedRoutes, long pendingOfflineOperations,
                   long pendingReturns, long pendingAuthorizations, long openIncidents) {
    }

    record SummaryMetrics(
            long salesCount,
            BigDecimal salesTotal,
            BigDecimal totalUnits,
            BigDecimal creditPlaced,
            long activeRoutes,
            long completedRoutes,
            int cashRecoveryPct,
            BigDecimal centralWarehouseValue,
            BigDecimal streetStockValue,
            List<SellerRanking> topSellers,
            List<ProductMix> productMix,
            List<CreditSeriesPoint> creditSeriesWeek,
            List<CreditSeriesPoint> creditSeriesMonth,
            List<RouteLoadSummary> routeSummaries,
            List<ProblematicSettlement> problematicSettlements
    ) {
    }

    record SellerRanking(String sellerName, BigDecimal cashTotal, BigDecimal creditTotal, BigDecimal total) {
    }

    record ProductMix(String productName, BigDecimal units, int percentage) {
    }

    record CreditSeriesPoint(LocalDate date, BigDecimal issued, BigDecimal collected) {
    }

    record RouteLoadSummary(
            UUID loadId,
            long loadNumber,
            UUID routeId,
            String routeCode,
            String routeName,
            LocalDate plannedDate,
            String loadStatus,
            String sellerName,
            BigDecimal totalLoaded,
            BigDecimal totalSold,
            BigDecimal remainingOnTruck,
            String unitLabel,
            BigDecimal salesTotal,
            BigDecimal deliveredCash,
            BigDecimal monetaryDifference,
            String settlementStatus,
            BigDecimal physicalDifferenceTotal
    ) {
    }

    record ProblematicSettlement(
            UUID id,
            UUID routeLoadId,
            long loadNumber,
            String routeCode,
            String routeName,
            String sellerName,
            String status,
            BigDecimal monetaryDifference,
            BigDecimal physicalDifferenceTotal
    ) {
    }
}
