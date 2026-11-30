package gt.com.aguapura.application.services;

import gt.com.aguapura.application.dto.dashboard.DashboardResponse;
import gt.com.aguapura.application.dto.dashboard.DashboardSummaryResponse;
import gt.com.aguapura.application.ports.CompanyConfigurationPersistencePort;
import gt.com.aguapura.application.ports.DashboardPort;
import gt.com.aguapura.domain.dashboard.DashboardDateRange;
import gt.com.aguapura.domain.exceptions.BusinessException;
import gt.com.aguapura.domain.exceptions.ErrorCategory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Service
public class DashboardApplicationService {
    private final DashboardPort dashboard;
    private final CompanyConfigurationPersistencePort company;
    private final Clock clock;

    @Autowired
    public DashboardApplicationService(DashboardPort dashboard, CompanyConfigurationPersistencePort company) {
        this(dashboard, company, Clock.systemUTC());
    }

    DashboardApplicationService(DashboardPort dashboard, CompanyConfigurationPersistencePort company, Clock clock) {
        this.dashboard = dashboard;
        this.company = company;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public DashboardResponse get(UUID actorId, boolean restrictedToSeller) {
        var configuration = company.find().orElseThrow(() -> new BusinessException(
                "COMPANY_CONFIGURATION_NOT_FOUND", "Configure los datos de la empresa.", ErrorCategory.NOT_FOUND));
        var generatedAt = clock.instant();
        var timezone = ZoneId.of(configuration.timezone());
        var range = DashboardDateRange.today(generatedAt, timezone);
        var metrics = dashboard.load(range.startInclusive(), range.endExclusive(),
                generatedAt.atZone(timezone).toLocalDate(), actorId, restrictedToSeller);
        var alerts = new ArrayList<DashboardResponse.DashboardAlertResponse>();
        addAlert(alerts, "CASH_SHORTAGE", "CRITICAL", "Faltante de efectivo",
                metrics.monetaryDifferences().signum() == 0 ? 0 : 1);
        addAlert(alerts, "INVENTORY_SHORTAGE", "CRITICAL", "Diferencia de inventario",
                metrics.inventoryDifferences().signum() == 0 ? 0 : 1);
        addAlert(alerts, "WASTE_PENDING", "WARNING", "Mermas pendientes", metrics.pendingWastes());
        addAlert(alerts, "TRANSFER_PENDING", "WARNING", "Transferencias pendientes", metrics.pendingTransfers());
        addAlert(alerts, "SYNC_PENDING", "WARNING", "Operaciones offline pendientes", metrics.pendingOfflineOperations());
        addAlert(alerts, "ROUTE_OPEN", "WARNING", "Rutas sin cerrar", metrics.activeRoutes());
        addAlert(alerts, "INCIDENT_OPEN", "CRITICAL", "Incidencias abiertas", metrics.openIncidents());
        return new DashboardResponse(generatedAt, configuration.timezone(), configuration.currencyCode(),
                metrics.salesToday(), metrics.expectedCash(), metrics.deliveredCash(), metrics.transfers(),
                metrics.credit(), metrics.monetaryDifferences(), metrics.inventoryDifferences(),
                metrics.approvedWasteUnits(), metrics.pendingWastes(), metrics.provisionalCustomers(),
                metrics.pendingTransfers(), metrics.activeRoutes(), metrics.completedRoutes(),
                metrics.pendingOfflineOperations(), metrics.pendingReturns(), metrics.pendingAuthorizations(),
                metrics.openIncidents(), alerts);
    }

    private void addAlert(ArrayList<DashboardResponse.DashboardAlertResponse> alerts, String code,
                          String severity, String title, long count) {
        if (count > 0) alerts.add(new DashboardResponse.DashboardAlertResponse(code, severity, title, count));
    }

    @Transactional(readOnly = true)
    public DashboardSummaryResponse getSummary(UUID actorId, boolean restrictedToSeller,
                                              LocalDate from, LocalDate to) {
        var configuration = company.find().orElseThrow(() -> new BusinessException(
                "COMPANY_CONFIGURATION_NOT_FOUND", "Configure los datos de la empresa.", ErrorCategory.NOT_FOUND));
        var generatedAt = clock.instant();
        var timezoneId = ZoneId.of(configuration.timezone());
        LocalDate operationalDate = generatedAt.atZone(timezoneId).toLocalDate();
        LocalDate effectiveFrom = from != null ? from : operationalDate;
        LocalDate effectiveTo = to != null ? to : effectiveFrom;
        if (effectiveTo.isBefore(effectiveFrom)) {
            effectiveTo = effectiveFrom;
        }
        var todayRange = DashboardDateRange.today(generatedAt, timezoneId);
        var periodRange = DashboardDateRange.between(effectiveFrom, effectiveTo, timezoneId);

        var operational = get(actorId, restrictedToSeller);
        var summary = dashboard.loadSummary(
                periodRange.startInclusive(), periodRange.endExclusive(),
                effectiveFrom, effectiveTo,
                todayRange.startInclusive(), todayRange.endExclusive(),
                operationalDate, configuration.timezone(), actorId, restrictedToSeller);

        BigDecimal avgTicket = summary.salesCount() > 0
                ? summary.salesTotal().divide(BigDecimal.valueOf(summary.salesCount()), 2, RoundingMode.HALF_UP)
                : BigDecimal.ZERO;
        BigDecimal companyTotalValue = summary.centralWarehouseValue().add(summary.streetStockValue());

        List<DashboardSummaryResponse.SellerRankingRow> sellers = summary.topSellers().stream()
                .map(s -> new DashboardSummaryResponse.SellerRankingRow(s.sellerName(), s.cashTotal(), s.creditTotal(), s.total()))
                .toList();
        List<DashboardSummaryResponse.ProductMixRow> mix = summary.productMix().stream()
                .map(m -> new DashboardSummaryResponse.ProductMixRow(m.productName(), m.units(), m.percentage()))
                .toList();
        List<DashboardSummaryResponse.CreditSeriesRow> weekSeries = summary.creditSeriesWeek().stream()
                .map(c -> new DashboardSummaryResponse.CreditSeriesRow(c.date(), c.issued(), c.collected()))
                .toList();
        List<DashboardSummaryResponse.CreditSeriesRow> monthSeries = aggregateWeekly(summary.creditSeriesMonth());
        List<DashboardSummaryResponse.RouteLoadSummaryRow> routeRows = summary.routeSummaries().stream()
                .map(r -> new DashboardSummaryResponse.RouteLoadSummaryRow(
                        r.loadId(), "CARGA-%06d".formatted(r.loadNumber()), r.routeId(), r.routeCode(),
                        r.routeName(), r.plannedDate(), r.loadStatus(), r.sellerName(),
                        r.totalLoaded(), r.totalSold(), r.remainingOnTruck(), r.unitLabel(),
                        r.salesTotal(), r.deliveredCash(), r.monetaryDifference(),
                        r.settlementStatus(), r.physicalDifferenceTotal()))
                .toList();
        List<DashboardSummaryResponse.ProblematicSettlementRow> probRows = summary.problematicSettlements().stream()
                .map(p -> new DashboardSummaryResponse.ProblematicSettlementRow(
                        p.id(), p.routeLoadId(), "CARGA-%06d".formatted(p.loadNumber()), p.routeCode(),
                        p.routeName(), p.sellerName(), p.status(), p.monetaryDifference(), p.physicalDifferenceTotal()))
                .toList();

        return new DashboardSummaryResponse(
                generatedAt,
                configuration.timezone(),
                configuration.currencyCode(),
                effectiveFrom,
                effectiveTo,
                operational,
                summary.salesCount(),
                summary.salesTotal(),
                avgTicket,
                summary.totalUnits(),
                summary.creditPlaced(),
                summary.activeRoutes(),
                summary.completedRoutes(),
                summary.cashRecoveryPct(),
                summary.centralWarehouseValue(),
                summary.streetStockValue(),
                companyTotalValue,
                sellers,
                mix,
                weekSeries,
                monthSeries,
                routeRows,
                probRows
        );
    }

    private List<DashboardSummaryResponse.CreditSeriesRow> aggregateWeekly(List<DashboardPort.CreditSeriesPoint> daily) {
        List<DashboardSummaryResponse.CreditSeriesRow> weeks = new ArrayList<>();
        for (int i = 0; i < daily.size(); i += 7) {
            int end = Math.min(i + 7, daily.size());
            LocalDate bucketDate = daily.get(i).date();
            BigDecimal issued = BigDecimal.ZERO;
            BigDecimal collected = BigDecimal.ZERO;
            for (int j = i; j < end; j++) {
                issued = issued.add(daily.get(j).issued());
                collected = collected.add(daily.get(j).collected());
            }
            weeks.add(new DashboardSummaryResponse.CreditSeriesRow(bucketDate, issued, collected));
        }
        return weeks;
    }
}
