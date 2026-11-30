package gt.com.aguapura.infrastructure.database.adapters;

import gt.com.aguapura.application.ports.DashboardPort;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Repository
public class JdbcDashboardAdapter implements DashboardPort {
    private final JdbcClient jdbc;

    public JdbcDashboardAdapter(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public Metrics load(Instant start, Instant end, LocalDate operationalDate,
                        UUID actorId, boolean restricted) {
        return jdbc.sql("""
                WITH scoped_routes AS (
                  SELECT r.id FROM route r WHERE NOT :restricted OR EXISTS (
                    SELECT 1 FROM route_assignment ra JOIN seller own ON own.id=ra.seller_id
                    WHERE ra.route_id=r.id AND own.user_id=:actor
                      AND ra.valid_from<=CAST(:localDay AS date)
                      AND (ra.valid_to IS NULL OR ra.valid_to>=CAST(:localDay AS date)))
                ), valid_sales AS (
                  SELECT s.* FROM sale s
                  WHERE (
                    (s.route_id IS NOT NULL AND EXISTS (SELECT 1 FROM scoped_routes sr WHERE sr.id=s.route_id))
                    OR (s.origin_type = 'DIRECT_OFFICE' AND NOT :restricted)
                  )
                  AND s.created_at>=:start AND s.created_at<:end
                  AND NOT EXISTS(SELECT 1 FROM annulment_request ar WHERE ar.sale_id=s.id AND ar.status='APPROVED')
                )
                SELECT
                  COALESCE((SELECT sum(total) FROM valid_sales),0) sales_today,
                  COALESCE((SELECT sum(p.amount) FROM payment p JOIN valid_sales s ON s.id=p.sale_id
                    WHERE p.payment_method='CASH' AND p.status='CONFIRMED'),0) expected_cash,
                  COALESCE((SELECT sum(cd.amount) FROM cash_delivery cd JOIN route_load rl ON rl.id=cd.route_load_id
                    JOIN scoped_routes sr ON sr.id=rl.route_id WHERE cd.delivered_at>=:start AND cd.delivered_at<:end),0) delivered_cash,
                  COALESCE((SELECT sum(p.amount) FROM payment p JOIN valid_sales s ON s.id=p.sale_id
                    WHERE p.payment_method='TRANSFER' AND p.status<>'REJECTED'),0) transfers,
                  COALESCE((SELECT sum(p.amount) FROM payment p JOIN valid_sales s ON s.id=p.sale_id
                    WHERE p.payment_method='CREDIT' AND p.status='APPLIED'),0) credit,
                  COALESCE((SELECT sum(abs(st.monetary_difference)) FROM settlement st JOIN scoped_routes sr ON sr.id=st.route_id
                    WHERE st.calculated_at>=:start AND st.calculated_at<:end),0) monetary_differences,
                  COALESCE((SELECT sum(abs(st.physical_difference_total)) FROM settlement st JOIN scoped_routes sr ON sr.id=st.route_id
                    WHERE st.calculated_at>=:start AND st.calculated_at<:end),0) inventory_differences,
                  COALESCE((SELECT sum(wi.approved_base_units) FROM waste_item wi JOIN waste w ON w.id=wi.waste_id
                    JOIN scoped_routes sr ON sr.id=w.route_id WHERE w.received_at_server>=:start AND w.received_at_server<:end
                    AND w.status IN ('APPROVED','PARTIALLY_APPROVED')),0) approved_waste_units,
                  (SELECT count(*) FROM waste w JOIN scoped_routes sr ON sr.id=w.route_id
                    WHERE w.status IN ('PENDING_REVIEW','PENDING_SECOND_APPROVAL')) pending_wastes,
                  (SELECT count(*) FROM customer c WHERE c.registration_state='PENDING_REVIEW'
                    AND (NOT :restricted OR c.created_by=:actor)) provisional_customers,
                  (SELECT count(*) FROM payment p JOIN sale s ON s.id=p.sale_id
                    WHERE ((s.route_id IS NOT NULL AND EXISTS(SELECT 1 FROM scoped_routes sr WHERE sr.id=s.route_id))
                           OR (s.origin_type = 'DIRECT_OFFICE' AND NOT :restricted))
                      AND p.payment_method='TRANSFER' AND p.status='PENDING_VERIFICATION') pending_transfers,
                  (SELECT count(*) FROM route_load rl JOIN scoped_routes sr ON sr.id=rl.route_id WHERE rl.status='STARTED') active_routes,
                  (SELECT count(*) FROM settlement st JOIN scoped_routes sr ON sr.id=st.route_id
                    WHERE st.closed_at>=:start AND st.closed_at<:end) completed_routes,
                  (SELECT count(*) FROM sync_operation so WHERE (NOT :restricted OR so.user_id=:actor)
                    AND (so.processing_status<>'COMPLETED' OR so.result_status IN ('CONFLICT','RETRY'))) pending_offline_operations,
                  (SELECT count(*) FROM customer_return cr JOIN scoped_routes sr ON sr.id=cr.route_id
                    WHERE cr.status='PENDING_RECEIPT') pending_returns,
                  (SELECT count(*) FROM authorization_request ar WHERE ar.status='REQUESTED'
                    AND (NOT :restricted OR ar.requested_by=:actor)) pending_authorizations,
                  (SELECT count(*) FROM incident i WHERE i.status IN ('OPEN','INVESTIGATING')
                    AND (i.route_id IS NULL OR EXISTS(SELECT 1 FROM scoped_routes sr WHERE sr.id=i.route_id))) open_incidents
                """).param("restricted", restricted).param("actor", actorId)
                .param("localDay", operationalDate)
                .param("start", start.atOffset(ZoneOffset.UTC)).param("end", end.atOffset(ZoneOffset.UTC))
                .query((rs, row) -> map(rs)).single();
    }

    private Metrics map(ResultSet rs) throws SQLException {
        return new Metrics(rs.getBigDecimal("sales_today"), rs.getBigDecimal("expected_cash"),
                rs.getBigDecimal("delivered_cash"), rs.getBigDecimal("transfers"), rs.getBigDecimal("credit"),
                rs.getBigDecimal("monetary_differences"), rs.getBigDecimal("inventory_differences"),
                rs.getBigDecimal("approved_waste_units"), rs.getLong("pending_wastes"),
                rs.getLong("provisional_customers"), rs.getLong("pending_transfers"),
                rs.getLong("active_routes"), rs.getLong("completed_routes"),
                rs.getLong("pending_offline_operations"), rs.getLong("pending_returns"),
                rs.getLong("pending_authorizations"), rs.getLong("open_incidents"));
    }

    @Override
    public SummaryMetrics loadSummary(Instant periodStart, Instant periodEnd, LocalDate fromDate, LocalDate toDate,
                                      Instant todayStart, Instant todayEnd, LocalDate operationalDate,
                                      String timezone, UUID actorId, boolean restricted) {
        var periodTotals = jdbc.sql("""
                WITH scoped_routes AS (
                  SELECT r.id FROM route r WHERE NOT :restricted OR EXISTS (
                    SELECT 1 FROM route_assignment ra JOIN seller own ON own.id=ra.seller_id
                    WHERE ra.route_id=r.id AND own.user_id=:actor
                      AND ra.valid_from<=CAST(:localDay AS date)
                      AND (ra.valid_to IS NULL OR ra.valid_to>=CAST(:localDay AS date)))
                ), valid_sales AS (
                  SELECT s.id, s.total FROM sale s
                  WHERE (
                    (s.route_id IS NOT NULL AND EXISTS (SELECT 1 FROM scoped_routes sr WHERE sr.id=s.route_id))
                    OR (s.origin_type = 'DIRECT_OFFICE' AND NOT :restricted)
                  )
                  AND s.created_at >= :pStart AND s.created_at < :pEnd
                  AND NOT EXISTS(SELECT 1 FROM annulment_request ar WHERE ar.sale_id=s.id AND ar.status='APPROVED')
                )
                SELECT
                  (SELECT count(*) FROM valid_sales) AS sales_count,
                  COALESCE((SELECT sum(total) FROM valid_sales), 0) AS sales_total,
                  COALESCE((SELECT sum(si.quantity_base_units) FROM sale_item si JOIN valid_sales vs ON vs.id=si.sale_id), 0) AS total_units,
                  COALESCE((SELECT sum(p.amount) FROM payment p JOIN valid_sales vs ON vs.id=p.sale_id
                    WHERE p.payment_method='CREDIT' AND p.status='APPLIED'), 0) AS credit_placed
                """)
                .param("restricted", restricted)
                .param("actor", actorId)
                .param("localDay", operationalDate)
                .param("pStart", Timestamp.from(periodStart))
                .param("pEnd", Timestamp.from(periodEnd))
                .query((rs, row) -> new Object[]{
                        rs.getLong("sales_count"),
                        rs.getBigDecimal("sales_total"),
                        rs.getBigDecimal("total_units"),
                        rs.getBigDecimal("credit_placed")
                }).single();

        long salesCount = (long) periodTotals[0];
        BigDecimal salesTotal = (BigDecimal) periodTotals[1];
        BigDecimal totalUnits = (BigDecimal) periodTotals[2];
        BigDecimal creditPlaced = (BigDecimal) periodTotals[3];

        var topSellers = jdbc.sql("""
                WITH scoped_routes AS (
                  SELECT r.id FROM route r WHERE NOT :restricted OR EXISTS (
                    SELECT 1 FROM route_assignment ra JOIN seller own ON own.id=ra.seller_id
                    WHERE ra.route_id=r.id AND own.user_id=:actor
                      AND ra.valid_from<=CAST(:localDay AS date)
                      AND (ra.valid_to IS NULL OR ra.valid_to>=CAST(:localDay AS date)))
                ), valid_sales AS (
                  SELECT s.id, s.seller_id, s.total,
                         COALESCE(sl.display_name, 'Administración') AS seller_name
                  FROM sale s
                  LEFT JOIN seller sl ON sl.id = s.seller_id
                  WHERE (
                    (s.route_id IS NOT NULL AND EXISTS (SELECT 1 FROM scoped_routes sr WHERE sr.id=s.route_id))
                    OR (s.origin_type = 'DIRECT_OFFICE' AND NOT :restricted)
                  )
                  AND s.created_at >= :pStart AND s.created_at < :pEnd
                  AND NOT EXISTS(SELECT 1 FROM annulment_request ar WHERE ar.sale_id=s.id AND ar.status='APPROVED')
                ), sale_credit AS (
                  SELECT p.sale_id, COALESCE(SUM(p.amount), 0) AS credit_amt
                  FROM payment p
                  WHERE p.payment_method='CREDIT' AND p.status='APPLIED'
                    AND p.sale_id IN (SELECT id FROM valid_sales)
                  GROUP BY p.sale_id
                )
                SELECT vs.seller_name,
                       COALESCE(SUM(GREATEST(0, vs.total - COALESCE(sc.credit_amt, 0))), 0) AS cash_total,
                       COALESCE(SUM(COALESCE(sc.credit_amt, 0)), 0) AS credit_total,
                       COALESCE(SUM(vs.total), 0) AS total
                FROM valid_sales vs
                LEFT JOIN sale_credit sc ON sc.sale_id = vs.id
                GROUP BY vs.seller_name
                ORDER BY total DESC
                """)
                .param("restricted", restricted)
                .param("actor", actorId)
                .param("localDay", operationalDate)
                .param("pStart", Timestamp.from(periodStart))
                .param("pEnd", Timestamp.from(periodEnd))
                .query((rs, row) -> new SellerRanking(
                        rs.getString("seller_name"),
                        rs.getBigDecimal("cash_total"),
                        rs.getBigDecimal("credit_total"),
                        rs.getBigDecimal("total")
                )).list();

        var rawMix = jdbc.sql("""
                WITH scoped_routes AS (
                  SELECT r.id FROM route r WHERE NOT :restricted OR EXISTS (
                    SELECT 1 FROM route_assignment ra JOIN seller own ON own.id=ra.seller_id
                    WHERE ra.route_id=r.id AND own.user_id=:actor
                      AND ra.valid_from<=CAST(:localDay AS date)
                      AND (ra.valid_to IS NULL OR ra.valid_to>=CAST(:localDay AS date)))
                )
                SELECT p.name AS product_name,
                       COALESCE(SUM(si.quantity_base_units), 0) AS units
                FROM sale_item si
                JOIN sale s ON s.id = si.sale_id
                JOIN product p ON p.id = si.product_id
                WHERE (
                  (s.route_id IS NOT NULL AND EXISTS (SELECT 1 FROM scoped_routes sr WHERE sr.id=s.route_id))
                  OR (s.origin_type = 'DIRECT_OFFICE' AND NOT :restricted)
                )
                AND s.created_at >= :pStart AND s.created_at < :pEnd
                AND NOT EXISTS(SELECT 1 FROM annulment_request ar WHERE ar.sale_id=s.id AND ar.status='APPROVED')
                GROUP BY p.name
                ORDER BY units DESC
                """)
                .param("restricted", restricted)
                .param("actor", actorId)
                .param("localDay", operationalDate)
                .param("pStart", Timestamp.from(periodStart))
                .param("pEnd", Timestamp.from(periodEnd))
                .query((rs, row) -> Map.entry(rs.getString("product_name"), rs.getBigDecimal("units")))
                .list();

        BigDecimal mixTotal = rawMix.stream().map(Map.Entry::getValue).reduce(BigDecimal.ZERO, BigDecimal::add);
        List<ProductMix> productMix = new ArrayList<>();
        if (mixTotal.signum() > 0) {
            for (var e : rawMix) {
                int pct = e.getValue().multiply(BigDecimal.valueOf(100))
                        .divide(mixTotal, 0, RoundingMode.HALF_UP).intValue();
                productMix.add(new ProductMix(e.getKey(), e.getValue(), pct));
            }
        }

        var valuations = jdbc.sql("""
                WITH active_prices AS (
                  SELECT DISTINCT ON (pp.product_id) pp.product_id, pt.unit_price
                  FROM product_presentation pp
                  JOIN price_tier pt ON pt.product_presentation_id = pp.id
                  JOIN price_version pv ON pv.id = pt.price_version_id AND pv.status = 'ACTIVE'
                  JOIN price_list pl ON pl.id = pv.price_list_id AND pl.status = 'ACTIVE'
                  WHERE pp.active
                  ORDER BY pp.product_id, pt.min_base_units ASC, pt.unit_price ASC
                )
                SELECT
                  COALESCE(SUM(CASE WHEN il.location_type = 'WAREHOUSE' THEN ib.quantity_base_units * COALESCE(ap.unit_price, 0) ELSE 0 END), 0) AS warehouse_val,
                  COALESCE(SUM(CASE WHEN il.location_type = 'ROUTE' THEN ib.quantity_base_units * COALESCE(ap.unit_price, 0) ELSE 0 END), 0) AS street_val
                FROM inventory_balance ib
                JOIN inventory_location il ON il.id = ib.location_id AND il.active
                LEFT JOIN active_prices ap ON ap.product_id = ib.product_id
                """)
                .query((rs, row) -> new BigDecimal[]{
                        rs.getBigDecimal("warehouse_val"),
                        rs.getBigDecimal("street_val")
                }).single();

        var routeSummaries = jdbc.sql("""
                WITH scoped_routes AS (
                  SELECT r.id FROM route r WHERE NOT :restricted OR EXISTS (
                    SELECT 1 FROM route_assignment ra JOIN seller own ON own.id=ra.seller_id
                    WHERE ra.route_id=r.id AND own.user_id=:actor
                      AND ra.valid_from<=CAST(:localDay AS date)
                      AND (ra.valid_to IS NULL OR ra.valid_to>=CAST(:localDay AS date)))
                ), target_loads AS (
                  SELECT rl.id, rl.load_number, rl.route_id, r.code AS route_code, r.name AS route_name,
                         rl.planned_date, rl.status AS load_status, rl.started_at,
                         COALESCE(sl.display_name, recv.username, creator.username, 'Vendedor') AS seller_name
                  FROM route_load rl
                  JOIN route r ON r.id = rl.route_id
                  JOIN scoped_routes sr ON sr.id = rl.route_id
                  LEFT JOIN app_user recv ON recv.id = rl.seller_received_by
                  LEFT JOIN seller sl ON sl.user_id = recv.id
                  LEFT JOIN app_user creator ON creator.id = rl.created_by
                  WHERE rl.load_type = 'INITIAL'
                    AND (
                      (rl.planned_date >= CAST(:fromDate AS date) AND rl.planned_date <= CAST(:toDate AS date))
                      OR (CAST(:isTodayFilter AS boolean) AND rl.status IN ('PREPARED','WAREHOUSE_CONFIRMED','RECEIVED','STARTED'))
                    )
                ), load_units AS (
                  SELECT rli.route_load_id,
                         COALESCE(SUM(rli.quantity_base_units), 0) AS loaded_qty,
                         MIN(u.code) AS unit_label
                  FROM route_load_item rli
                  JOIN product p ON p.id = rli.product_id
                  JOIN unit_of_measure u ON u.id = p.base_unit_id
                  WHERE rli.route_load_id IN (SELECT id FROM target_loads)
                  GROUP BY rli.route_load_id
                ), load_corr AS (
                  SELECT rlc.route_load_id, COALESCE(SUM(rlc.quantity_delta), 0) AS delta_qty
                  FROM route_load_correction rlc
                  WHERE rlc.route_load_id IN (SELECT id FROM target_loads)
                  GROUP BY rlc.route_load_id
                ), sett_items AS (
                  SELECT st.route_load_id,
                         COALESCE(SUM(si.loaded_units), 0) AS loaded_units,
                         COALESCE(SUM(si.sold_units), 0) AS sold_units,
                         COALESCE(SUM(si.physical_difference), 0) AS phys_diff
                  FROM settlement st
                  JOIN settlement_item si ON si.settlement_id = st.id
                  WHERE st.route_load_id IN (SELECT id FROM target_loads)
                  GROUP BY st.route_load_id
                ), live_sales_totals AS (
                  SELECT tl.id AS load_id,
                         COALESCE(SUM(s.total), 0) AS sales_total
                  FROM target_loads tl
                  LEFT JOIN sale s ON (s.route_load_id = tl.id OR (s.route_load_id IS NULL AND s.route_id = tl.route_id AND tl.started_at IS NOT NULL AND s.created_at >= tl.started_at))
                    AND s.status = 'CONFIRMED'
                    AND NOT EXISTS(SELECT 1 FROM annulment_request ar WHERE ar.sale_id = s.id AND ar.status = 'APPROVED')
                  GROUP BY tl.id
                ), live_sales_units AS (
                  SELECT tl.id AS load_id,
                         COALESCE(SUM(si.quantity_base_units), 0) AS sold_units
                  FROM target_loads tl
                  LEFT JOIN sale s2 ON (s2.route_load_id = tl.id OR (s2.route_load_id IS NULL AND s2.route_id = tl.route_id AND tl.started_at IS NOT NULL AND s2.created_at >= tl.started_at))
                    AND s2.status = 'CONFIRMED'
                    AND NOT EXISTS(SELECT 1 FROM annulment_request ar WHERE ar.sale_id = s2.id AND ar.status = 'APPROVED')
                  LEFT JOIN sale_item si ON si.sale_id = s2.id
                  GROUP BY tl.id
                )
                SELECT tl.id AS load_id, tl.load_number, tl.route_id, tl.route_code, tl.route_name,
                       tl.planned_date, tl.load_status,
                       COALESCE(sl_sett.display_name, tl.seller_name) AS seller_name,
                       COALESCE(NULLIF(si.loaded_units, 0), COALESCE(lu.loaded_qty, 0) + COALESCE(lc.delta_qty, 0)) AS total_loaded,
                       COALESCE(si.sold_units, lsu.sold_units, 0) AS total_sold,
                       GREATEST(0, COALESCE(NULLIF(si.loaded_units, 0), COALESCE(lu.loaded_qty, 0) + COALESCE(lc.delta_qty, 0)) - COALESCE(si.sold_units, lsu.sold_units, 0)) AS remaining_on_truck,
                       COALESCE(lu.unit_label, 'GARRAFON') AS unit_label,
                       COALESCE(st.sales_total, lst.sales_total, 0) AS sales_total,
                       COALESCE(st.delivered_cash, 0) AS delivered_cash,
                       COALESCE(st.monetary_difference, COALESCE(st.sales_total, lst.sales_total, 0) - COALESCE(st.delivered_cash, 0)) AS monetary_difference,
                       st.status AS settlement_status,
                       COALESCE(st.physical_difference_total, 0) AS physical_difference_total
                FROM target_loads tl
                LEFT JOIN settlement st ON st.route_load_id = tl.id
                LEFT JOIN route_load rl_s ON rl_s.id = st.route_load_id
                LEFT JOIN seller sl_sett ON sl_sett.user_id = rl_s.seller_received_by
                LEFT JOIN load_units lu ON lu.route_load_id = tl.id
                LEFT JOIN load_corr lc ON lc.route_load_id = tl.id
                LEFT JOIN sett_items si ON si.route_load_id = tl.id
                LEFT JOIN live_sales_totals lst ON lst.load_id = tl.id
                LEFT JOIN live_sales_units lsu ON lsu.load_id = tl.id
                ORDER BY tl.planned_date DESC, tl.load_number DESC
                """)
                .param("restricted", restricted)
                .param("actor", actorId)
                .param("localDay", operationalDate)
                .param("fromDate", fromDate)
                .param("toDate", toDate)
                .param("isTodayFilter", fromDate.equals(operationalDate) && toDate.equals(operationalDate))
                .query((rs, row) -> new RouteLoadSummary(
                        rs.getObject("load_id", UUID.class),
                        rs.getLong("load_number"),
                        rs.getObject("route_id", UUID.class),
                        rs.getString("route_code"),
                        rs.getString("route_name"),
                        rs.getObject("planned_date", LocalDate.class),
                        rs.getString("load_status"),
                        rs.getString("seller_name"),
                        rs.getBigDecimal("total_loaded"),
                        rs.getBigDecimal("total_sold"),
                        rs.getBigDecimal("remaining_on_truck"),
                        rs.getString("unit_label"),
                        rs.getBigDecimal("sales_total"),
                        rs.getBigDecimal("delivered_cash"),
                        rs.getBigDecimal("monetary_difference"),
                        rs.getString("settlement_status"),
                        rs.getBigDecimal("physical_difference_total")
                )).list();

        long activeRoutes = routeSummaries.stream()
                .filter(r -> !"SETTLED".equals(r.loadStatus()) && !"CLOSED".equals(r.settlementStatus()))
                .count();
        long completedRoutes = routeSummaries.stream()
                .filter(r -> "SETTLED".equals(r.loadStatus()) || "CLOSED".equals(r.settlementStatus()))
                .count();

        BigDecimal totalExpected = BigDecimal.ZERO;
        BigDecimal totalDelivered = BigDecimal.ZERO;
        for (var r : routeSummaries) {
            totalExpected = totalExpected.add(r.salesTotal());
            totalDelivered = totalDelivered.add(r.deliveredCash());
        }
        int cashRecoveryPct = totalExpected.signum() > 0
                ? Math.min(100, totalDelivered.multiply(BigDecimal.valueOf(100)).divide(totalExpected, 0, RoundingMode.HALF_UP).intValue())
                : (completedRoutes > 0 ? 100 : 100);

        var problematicSettlements = jdbc.sql("""
                WITH scoped_routes AS (
                  SELECT r.id FROM route r WHERE NOT :restricted OR EXISTS (
                    SELECT 1 FROM route_assignment ra JOIN seller own ON own.id=ra.seller_id
                    WHERE ra.route_id=r.id AND own.user_id=:actor
                      AND ra.valid_from<=CAST(:localDay AS date)
                      AND (ra.valid_to IS NULL OR ra.valid_to>=CAST(:localDay AS date)))
                )
                SELECT st.id, st.route_load_id, rl.load_number, r.code AS route_code, r.name AS route_name,
                       COALESCE(sl.display_name, recv.username, 'Vendedor') AS seller_name,
                       st.status, st.monetary_difference, st.physical_difference_total
                FROM settlement st
                JOIN route_load rl ON rl.id = st.route_load_id
                JOIN route r ON r.id = st.route_id
                JOIN scoped_routes sr ON sr.id = st.route_id
                LEFT JOIN app_user recv ON recv.id = rl.seller_received_by
                LEFT JOIN seller sl ON sl.user_id = recv.id
                WHERE ABS(st.monetary_difference) > 0.01 OR ABS(st.physical_difference_total) > 0.01
                ORDER BY st.calculated_at DESC
                LIMIT 20
                """)
                .param("restricted", restricted)
                .param("actor", actorId)
                .param("localDay", operationalDate)
                .query((rs, row) -> new ProblematicSettlement(
                        rs.getObject("id", UUID.class),
                        rs.getObject("route_load_id", UUID.class),
                        rs.getLong("load_number"),
                        rs.getString("route_code"),
                        rs.getString("route_name"),
                        rs.getString("seller_name"),
                        rs.getString("status"),
                        rs.getBigDecimal("monetary_difference"),
                        rs.getBigDecimal("physical_difference_total")
                )).list();

        var creditSeriesWeek = loadCreditSeries(operationalDate.minusDays(6), operationalDate, timezone, restricted, actorId, operationalDate);
        var creditSeriesMonth = loadCreditSeries(operationalDate.minusDays(27), operationalDate, timezone, restricted, actorId, operationalDate);

        return new SummaryMetrics(
                salesCount,
                salesTotal,
                totalUnits,
                creditPlaced,
                activeRoutes,
                completedRoutes,
                cashRecoveryPct,
                valuations[0],
                valuations[1],
                topSellers,
                productMix,
                creditSeriesWeek,
                creditSeriesMonth,
                routeSummaries,
                problematicSettlements
        );
    }

    private List<CreditSeriesPoint> loadCreditSeries(LocalDate startDay, LocalDate endDay, String timezone,
                                                     boolean restricted, UUID actorId, LocalDate operationalDate) {
        var rows = jdbc.sql("""
                WITH scoped_routes AS (
                  SELECT r.id FROM route r WHERE NOT :restricted OR EXISTS (
                    SELECT 1 FROM route_assignment ra JOIN seller own ON own.id=ra.seller_id
                    WHERE ra.route_id=r.id AND own.user_id=:actor
                      AND ra.valid_from<=CAST(:localDay AS date)
                      AND (ra.valid_to IS NULL OR ra.valid_to>=CAST(:localDay AS date)))
                ), days AS (
                  SELECT generate_series(CAST(:startDay AS date), CAST(:endDay AS date), interval '1 day')::date AS day
                ), credit_issued AS (
                  SELECT (s.created_at AT TIME ZONE :tz)::date AS day, COALESCE(SUM(p.amount), 0) AS amt
                  FROM payment p
                  JOIN sale s ON s.id = p.sale_id
                  WHERE p.payment_method = 'CREDIT' AND p.status = 'APPLIED'
                    AND (s.created_at AT TIME ZONE :tz)::date BETWEEN CAST(:startDay AS date) AND CAST(:endDay AS date)
                    AND NOT EXISTS(SELECT 1 FROM annulment_request ar WHERE ar.sale_id=s.id AND ar.status='APPROVED')
                    AND (
                      (s.route_id IS NOT NULL AND EXISTS (SELECT 1 FROM scoped_routes sr WHERE sr.id=s.route_id))
                      OR (s.origin_type = 'DIRECT_OFFICE' AND NOT :restricted)
                    )
                  GROUP BY 1
                ), credit_collected AS (
                  SELECT (cp.created_at AT TIME ZONE :tz)::date AS day, COALESCE(SUM(cp.amount), 0) AS amt
                  FROM credit_payment cp
                  WHERE cp.status IN ('CONFIRMED', 'VERIFIED')
                    AND (cp.created_at AT TIME ZONE :tz)::date BETWEEN CAST(:startDay AS date) AND CAST(:endDay AS date)
                  GROUP BY 1
                )
                SELECT d.day,
                       COALESCE(ci.amt, 0) AS issued,
                       COALESCE(cc.amt, 0) AS collected
                FROM days d
                LEFT JOIN credit_issued ci ON ci.day = d.day
                LEFT JOIN credit_collected cc ON cc.day = d.day
                ORDER BY d.day ASC
                """)
                .param("restricted", restricted)
                .param("actor", actorId)
                .param("localDay", operationalDate)
                .param("startDay", startDay)
                .param("endDay", endDay)
                .param("tz", timezone)
                .query((rs, row) -> new CreditSeriesPoint(
                        rs.getObject("day", LocalDate.class),
                        rs.getBigDecimal("issued"),
                        rs.getBigDecimal("collected")
                )).list();
        return rows;
    }
}
