package gt.com.aguapura.application.dto.dashboard;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public record DashboardSummaryResponse(
        Instant generatedAt,
        String timezone,
        String currencyCode,
        LocalDate fromDate,
        LocalDate toDate,
        DashboardResponse operational,
        long salesCount,
        BigDecimal salesTotal,
        BigDecimal avgTicket,
        BigDecimal totalUnits,
        BigDecimal creditPlaced,
        long activeRoutes,
        long completedRoutes,
        int cashRecoveryPct,
        BigDecimal centralWarehouseValue,
        BigDecimal streetStockValue,
        BigDecimal companyTotalValue,
        List<SellerRankingRow> topSellers,
        List<ProductMixRow> productMix,
        List<CreditSeriesRow> creditSeriesWeek,
        List<CreditSeriesRow> creditSeriesMonth,
        List<RouteLoadSummaryRow> routeSummaries,
        List<ProblematicSettlementRow> problematicSettlements
) {
    public record SellerRankingRow(String sellerName, BigDecimal cashTotal, BigDecimal creditTotal, BigDecimal total) {
    }

    public record ProductMixRow(String productName, BigDecimal units, int percentage) {
    }

    public record CreditSeriesRow(LocalDate date, BigDecimal issued, BigDecimal collected) {
    }

    public record RouteLoadSummaryRow(
            UUID loadId,
            String loadNumber,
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

    public record ProblematicSettlementRow(
            UUID id,
            UUID routeLoadId,
            String loadNumber,
            String routeCode,
            String routeName,
            String sellerName,
            String status,
            BigDecimal monetaryDifference,
            BigDecimal physicalDifferenceTotal
    ) {
    }
}
