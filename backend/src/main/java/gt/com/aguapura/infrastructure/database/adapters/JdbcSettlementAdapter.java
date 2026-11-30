package gt.com.aguapura.infrastructure.database.adapters;

import gt.com.aguapura.application.ports.SettlementPort;
import gt.com.aguapura.domain.exceptions.BusinessException;
import gt.com.aguapura.domain.exceptions.ErrorCategory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Repository
public class JdbcSettlementAdapter implements SettlementPort {
    static final String CURRENT_STARTED_INITIAL_LOAD_LOCK_SQL = """
            SELECT id FROM route_load
            WHERE id=:id AND load_type='INITIAL' AND status='STARTED'
            FOR UPDATE
            """;

    private final JdbcClient jdbc;

    public JdbcSettlementAdapter(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public boolean sellerOwnsLoad(UUID userId, UUID routeLoadId) {
        return Boolean.TRUE.equals(jdbc.sql("""
                SELECT EXISTS(SELECT 1 FROM route_load rl JOIN route_assignment ra ON ra.route_id=rl.route_id
                JOIN seller s ON s.id=ra.seller_id WHERE rl.id=:loadId AND s.user_id=:userId
                  AND ra.valid_from<=rl.planned_date AND (ra.valid_to IS NULL OR ra.valid_to>=rl.planned_date))
                """).param("loadId", routeLoadId).param("userId", userId).query(Boolean.class).single());
    }

    @Override
    public Source loadSource(UUID routeLoadId) {
        var source = jdbc.sql("""
                SELECT rl.id,rl.load_number,rl.route_id,r.code route_code,r.name route_name,rl.status,
                       rl.started_at,COALESCE(s.display_name,receiver.username) seller_name
                FROM route_load rl JOIN route r ON r.id=rl.route_id
                LEFT JOIN app_user receiver ON receiver.id=rl.seller_received_by
                LEFT JOIN seller s ON s.user_id=receiver.id
                WHERE rl.id=:id FOR UPDATE OF rl
                """).param("id", routeLoadId).query((rs, row) -> new Source(
                rs.getObject("id", UUID.class), rs.getLong("load_number"), rs.getObject("route_id", UUID.class),
                rs.getString("route_code"), rs.getString("route_name"), rs.getString("seller_name"),
                rs.getString("status"), rs.getTimestamp("started_at") == null ? null : rs.getTimestamp("started_at").toInstant(),
                List.of(), null, List.of())).optional().orElseThrow(this::notFound);
        if (source.startedAt() == null) throw new BusinessException("SETTLEMENT_LOAD_NOT_STARTED",
                "La carga debe estar iniciada antes de calcular su liquidación.", ErrorCategory.CONFLICT);
        var products = jdbc.sql("""
                SELECT p.id product_id,p.code product_code,p.name product_name,loaded.loaded_units,
                    COALESCE((SELECT SUM(si.quantity_base_units) FROM sale_item si JOIN sale sale ON sale.id=si.sale_id
                        WHERE (sale.route_load_id = rl.id OR (sale.route_id=rl.route_id AND sale.created_at>=rl.started_at AND sale.created_at<=COALESCE((SELECT closed_at FROM settlement WHERE route_load_id=rl.id),now())))
                          AND si.product_id=p.id AND sale.status='CONFIRMED'
                          AND NOT EXISTS(SELECT 1 FROM annulment_request ar WHERE ar.sale_id=sale.id AND ar.status='APPROVED')
                          AND sale.created_at>=rl.started_at AND sale.created_at<=COALESCE((SELECT closed_at FROM settlement WHERE route_load_id=rl.id),now())),0) sold_units,
                    COALESCE((SELECT SUM(ri.received_base_units) FROM return_item ri JOIN customer_return cr ON cr.id=ri.return_id
                        WHERE cr.route_id=rl.route_id AND ri.product_id=p.id AND cr.return_type='UNSOLD_GOOD'
                          AND cr.status IN ('RECEIVED','PARTIALLY_RECEIVED') AND cr.received_at>=rl.started_at
                          AND cr.received_at<=COALESCE((SELECT closed_at FROM settlement WHERE route_load_id=rl.id),now())),0) returned_good_units,
                    COALESCE((SELECT SUM(ri.received_base_units) FROM return_item ri JOIN customer_return cr ON cr.id=ri.return_id
                        WHERE cr.route_id=rl.route_id AND ri.product_id=p.id AND cr.return_type='CUSTOMER_RETURN'
                          AND cr.status IN ('RECEIVED','PARTIALLY_RECEIVED') AND cr.received_at>=rl.started_at
                          AND cr.received_at<=COALESCE((SELECT closed_at FROM settlement WHERE route_load_id=rl.id),now())),0) customer_return_units,
                    COALESCE((SELECT SUM(wi.approved_base_units) FROM waste_item wi JOIN waste w ON w.id=wi.waste_id
                        WHERE w.route_id=rl.route_id AND wi.product_id=p.id AND w.status IN ('APPROVED','PARTIALLY_APPROVED')
                          AND w.received_at_server>=rl.started_at
                          AND w.received_at_server<=COALESCE((SELECT closed_at FROM settlement WHERE route_load_id=rl.id),now())),0) approved_waste_units
                FROM route_load rl
                JOIN LATERAL (
                    SELECT rli.product_id,
                           SUM(rli.quantity_base_units + COALESCE((SELECT SUM(rlc.quantity_delta)
                               FROM route_load_correction rlc WHERE rlc.route_load_id=source_load.id
                                 AND rlc.product_id=rli.product_id),0)) loaded_units
                    FROM route_load source_load JOIN route_load_item rli ON rli.route_load_id=source_load.id
                    WHERE source_load.route_id=rl.route_id AND (
                        source_load.id=rl.id OR (
                            source_load.load_type='REPLENISHMENT'
                            AND source_load.status IN ('RECEIVED','STARTED','SETTLED')
                            AND source_load.seller_received_at>=rl.started_at
                            AND source_load.seller_received_at<=COALESCE((SELECT closed_at FROM settlement WHERE route_load_id=rl.id),now())
                        )
                    )
                    GROUP BY rli.product_id
                ) loaded ON true
                JOIN product p ON p.id=loaded.product_id WHERE rl.id=:id ORDER BY p.name
                """).param("id", routeLoadId).query((rs, row) -> new ProductSource(
                rs.getObject("product_id", UUID.class), rs.getString("product_code"), rs.getString("product_name"),
                rs.getBigDecimal("loaded_units"), rs.getBigDecimal("sold_units"),
                rs.getBigDecimal("returned_good_units"), rs.getBigDecimal("customer_return_units"),
                rs.getBigDecimal("approved_waste_units"))).list();
        var financial = jdbc.sql("""
                SELECT
                  COALESCE((SELECT SUM(sale.total) FROM sale WHERE (sale.route_load_id = rl.id OR (sale.route_id=rl.route_id AND sale.created_at>=rl.started_at AND sale.created_at<=COALESCE((SELECT closed_at FROM settlement WHERE route_load_id=rl.id),now()))) AND sale.status='CONFIRMED'
                    AND NOT EXISTS(SELECT 1 FROM annulment_request ar WHERE ar.sale_id=sale.id AND ar.status='APPROVED')),0) sales_total,
                  COALESCE((SELECT SUM(pay.amount) FROM payment pay JOIN sale sale ON sale.id=pay.sale_id
                    WHERE (sale.route_load_id = rl.id OR (sale.route_id=rl.route_id AND sale.created_at>=rl.started_at AND sale.created_at<=COALESCE((SELECT closed_at FROM settlement WHERE route_load_id=rl.id),now())))
                      AND pay.payment_method='CASH' AND pay.status='CONFIRMED'
                      AND NOT EXISTS(SELECT 1 FROM annulment_request ar WHERE ar.sale_id=sale.id AND ar.status='APPROVED')),0) sales_cash,
                  COALESCE((SELECT SUM(cp.amount) FROM credit_payment cp
                    WHERE cp.payment_method='CASH' AND cp.status='CONFIRMED'
                      AND (cp.route_load_id=rl.id OR (cp.collected_by=rl.seller_received_by AND cp.created_at>=rl.started_at
                        AND cp.created_at<=COALESCE((SELECT closed_at FROM settlement WHERE route_load_id=rl.id),now())))),0) credit_collections_cash,
                  COALESCE((SELECT SUM(cd.amount) FROM cash_delivery cd WHERE cd.route_load_id=rl.id),0) delivered_cash,
                  COALESCE((SELECT SUM(pay.amount) FROM payment pay JOIN sale sale ON sale.id=pay.sale_id
                    WHERE (sale.route_load_id = rl.id OR (sale.route_id=rl.route_id AND sale.created_at>=rl.started_at AND sale.created_at<=COALESCE((SELECT closed_at FROM settlement WHERE route_load_id=rl.id),now())))
                      AND pay.payment_method='TRANSFER' AND pay.status='VERIFIED'
                      AND NOT EXISTS(SELECT 1 FROM annulment_request ar WHERE ar.sale_id=sale.id AND ar.status='APPROVED')),0)
                  +
                  COALESCE((SELECT SUM(cp.amount) FROM credit_payment cp
                    WHERE cp.payment_method='TRANSFER' AND cp.status='VERIFIED'
                      AND (cp.route_load_id=rl.id OR (cp.collected_by=rl.seller_received_by AND cp.created_at>=rl.started_at
                        AND cp.created_at<=COALESCE((SELECT closed_at FROM settlement WHERE route_load_id=rl.id),now())))),0) verified_transfers,
                  COALESCE((SELECT SUM(pay.amount) FROM payment pay JOIN sale sale ON sale.id=pay.sale_id
                    WHERE (sale.route_load_id = rl.id OR (sale.route_id=rl.route_id AND sale.created_at>=rl.started_at AND sale.created_at<=COALESCE((SELECT closed_at FROM settlement WHERE route_load_id=rl.id),now())))
                      AND pay.payment_method='CREDIT' AND pay.status='APPLIED'
                      AND NOT EXISTS(SELECT 1 FROM annulment_request ar WHERE ar.sale_id=sale.id AND ar.status='APPROVED')),0) applied_credit
                FROM route_load rl WHERE rl.id=:id
                """).param("id", routeLoadId).query((rs, row) -> {
                    BigDecimal salesCash = rs.getBigDecimal("sales_cash");
                    BigDecimal creditCollectionsCash = rs.getBigDecimal("credit_collections_cash");
                    BigDecimal expectedCash = salesCash.add(creditCollectionsCash);
                    return new FinancialSource(
                            rs.getBigDecimal("sales_total"), salesCash, creditCollectionsCash,
                            expectedCash, rs.getBigDecimal("delivered_cash"),
                            rs.getBigDecimal("verified_transfers"), rs.getBigDecimal("applied_credit"));
                }).single();
        var blockers = blockers(routeLoadId);
        return new Source(source.routeLoadId(), source.loadNumber(), source.routeId(), source.routeCode(),
                source.routeName(), source.sellerName(), source.loadStatus(), source.startedAt(),
                products, financial, blockers);
    }

    private List<String> blockers(UUID loadId) {
        return jdbc.sql("""
                SELECT
                  (SELECT count(*) FROM payment p JOIN sale s ON s.id=p.sale_id JOIN route_load rl ON rl.route_id=s.route_id
                   WHERE rl.id=:id AND p.payment_method='TRANSFER' AND p.status='PENDING_VERIFICATION' AND s.created_at>=rl.started_at
                   AND NOT EXISTS(SELECT 1 FROM annulment_request ar WHERE ar.sale_id=s.id AND ar.status='APPROVED')
                  ) AS transfer_pending,
                  (SELECT count(*) FROM credit_payment cp JOIN route_load rl ON (cp.route_load_id=rl.id OR (cp.collected_by=rl.seller_received_by AND cp.created_at>=rl.started_at))
                   WHERE rl.id=:id AND cp.payment_method='TRANSFER' AND cp.status='PENDING_VERIFICATION'
                  ) AS credit_payment_transfer_pending,
                  (SELECT count(*) FROM waste w JOIN route_load rl ON rl.route_id=w.route_id WHERE rl.id=:id
                   AND w.status IN ('PENDING_REVIEW','PENDING_SECOND_APPROVAL') AND w.received_at_server>=rl.started_at
                  ) AS waste_pending,
                  (SELECT count(*) FROM customer_return cr JOIN route_load rl ON rl.route_id=cr.route_id WHERE rl.id=:id
                   AND cr.status='PENDING_RECEIPT' AND cr.received_at_server>=rl.started_at
                  ) AS return_pending,
                  (SELECT count(*) FROM customer c JOIN route_load rl ON c.created_by=rl.seller_received_by WHERE rl.id=:id
                   AND c.registration_state='PENDING_REVIEW' AND c.created_at>=rl.started_at
                  ) AS customer_review_pending,
                  (SELECT count(*) FROM sync_operation so JOIN route_load rl ON so.user_id=rl.seller_received_by WHERE rl.id=:id
                   AND so.received_at_server>=rl.started_at AND (so.processing_status<>'COMPLETED' OR so.result_status IN ('CONFLICT','RETRY'))
                  ) AS sync_conflict,
                  (SELECT count(*) FROM route_load rec JOIN route_load initial ON initial.route_id=rec.route_id
                   WHERE initial.id=:id AND rec.load_type='REPLENISHMENT' AND rec.created_at>=initial.started_at
                     AND rec.status IN ('PREPARED','WAREHOUSE_CONFIRMED')
                  ) AS replenishment_pending
                """).param("id", loadId).query((rs, row) -> {
                    var result = new ArrayList<String>();
                    checkBlocker(result, "TRANSFER_PENDING", rs.getInt("transfer_pending"));
                    checkBlocker(result, "CREDIT_PAYMENT_TRANSFER_PENDING", rs.getInt("credit_payment_transfer_pending"));
                    checkBlocker(result, "WASTE_PENDING", rs.getInt("waste_pending"));
                    checkBlocker(result, "RETURN_PENDING", rs.getInt("return_pending"));
                    checkBlocker(result, "CUSTOMER_REVIEW_PENDING", rs.getInt("customer_review_pending"));
                    checkBlocker(result, "SYNC_CONFLICT", rs.getInt("sync_conflict"));
                    checkBlocker(result, "REPLENISHMENT_PENDING", rs.getInt("replenishment_pending"));
                    return result;
                }).single();
    }

    private void checkBlocker(List<String> target, String code, int count) {
        if (count > 0) target.add(code + ":" + count);
    }

    @Override
    public SettlementView saveCalculation(NewCalculation item) {
        var existing = jdbc.sql("SELECT status FROM settlement WHERE route_load_id=:id FOR UPDATE")
                .param("id", item.source().routeLoadId()).query(String.class).optional();
        if (existing.filter("CLOSED"::equals).isPresent()) throw new BusinessException("SETTLEMENT_ALREADY_CLOSED",
                "La liquidación cerrada es inmutable.", ErrorCategory.CONFLICT);
        jdbc.sql("""
                INSERT INTO settlement(id,route_load_id,route_id,status,sales_total,sales_cash,credit_collections_cash,
                  expected_cash,delivered_cash,verified_transfers,applied_credit,monetary_difference,
                  physical_difference_total,blocking_reasons)
                VALUES (:id,:loadId,:routeId,:status,:sales,:salesCash,:creditCash,:cash,:delivered,:transfers,:credit,:moneyDiff,:physicalDiff,:blockers)
                ON CONFLICT (route_load_id) DO UPDATE SET status=excluded.status,sales_total=excluded.sales_total,
                  sales_cash=excluded.sales_cash,credit_collections_cash=excluded.credit_collections_cash,
                  expected_cash=excluded.expected_cash,delivered_cash=excluded.delivered_cash,
                  verified_transfers=excluded.verified_transfers,applied_credit=excluded.applied_credit,
                  monetary_difference=excluded.monetary_difference,physical_difference_total=excluded.physical_difference_total,
                  blocking_reasons=excluded.blocking_reasons,calculated_at=now(),version=settlement.version+1
                """).param("id", item.settlementId()).param("loadId", item.source().routeLoadId())
                .param("routeId", item.source().routeId()).param("status", item.status())
                .param("sales", item.source().financial().salesTotal())
                .param("salesCash", item.source().financial().salesCash())
                .param("creditCash", item.source().financial().creditCollectionsCash())
                .param("cash", item.source().financial().expectedCash())
                .param("delivered", item.source().financial().deliveredCash())
                .param("transfers", item.source().financial().verifiedTransfers())
                .param("credit", item.source().financial().appliedCredit())
                .param("moneyDiff", item.monetaryDifference()).param("physicalDiff", item.physicalDifferenceTotal())
                .param("blockers", String.join("\n", item.blockers())).update();
        UUID settlementId = jdbc.sql("SELECT id FROM settlement WHERE route_load_id=:id")
                .param("id", item.source().routeLoadId()).query(UUID.class).single();
        jdbc.sql("DELETE FROM settlement_item WHERE settlement_id=:id").param("id", settlementId).update();
        for (var row : item.items()) {
            jdbc.sql("""
                    INSERT INTO settlement_item(id,settlement_id,product_id,loaded_units,sold_units,
                      returned_good_units,customer_return_units,approved_waste_units,physical_difference)
                    VALUES (:id,:settlementId,:productId,:loaded,:sold,:returned,:customerReturned,:waste,:difference)
                    """).param("id", row.id()).param("settlementId", settlementId)
                    .param("productId", row.source().productId()).param("loaded", row.source().loadedUnits())
                    .param("sold", row.source().soldUnits()).param("returned", row.source().returnedGoodUnits())
                    .param("customerReturned", row.source().customerReturnUnits())
                    .param("waste", row.source().approvedWasteUnits()).param("difference", row.physicalDifference()).update();
        }
        return findOne(item.source().routeLoadId());
    }

    @Override
    public SettlementView close(UUID routeLoadId, UUID actorId, UUID deviceId, String notes) {
        UUID lockedLoad = jdbc.sql(CURRENT_STARTED_INITIAL_LOAD_LOCK_SQL)
                .param("id", routeLoadId).query(UUID.class).optional().orElseThrow(() ->
                new BusinessException("SETTLEMENT_NOT_READY", "La carga ya no está disponible para cierre.", ErrorCategory.CONFLICT));
        int changed = jdbc.sql("""
                UPDATE settlement SET status='CLOSED',closed_by=:actor,closed_device_id=:device,
                  closed_at=now(),close_notes=:notes,version=version+1 WHERE route_load_id=:loadId
                  AND status IN ('BALANCED','WITH_DIFFERENCE') AND blocking_reasons=''
                """).param("actor", actorId).param("device", deviceId).param("notes", notes)
                .param("loadId", routeLoadId).update();
        if (changed != 1) throw new BusinessException("SETTLEMENT_NOT_READY",
                "La liquidación no está lista para cierre.", ErrorCategory.CONFLICT);
        int loadChanged = jdbc.sql("UPDATE route_load SET status='SETTLED',version=version+1 WHERE id=:id AND status='STARTED'")
                .param("id", lockedLoad).update();
        if (loadChanged != 1) throw new BusinessException("SETTLEMENT_NOT_READY",
                "La carga cambió de estado durante el cierre.", ErrorCategory.CONFLICT);
        jdbc.sql("""
                DELETE FROM route_assignment
                WHERE route_id = (SELECT route_id FROM route_load WHERE id = :loadId)
                  AND (valid_to IS NULL OR valid_to >= current_date)
                """).param("loadId", routeLoadId).update();
        return findOne(routeLoadId);
    }

    @Override
    public CashDeliveryView addCashDelivery(UUID routeLoadId, UUID receivedBy, UUID deviceId,
                                            BigDecimal amount, String notes) {
        UUID id = UUID.randomUUID();
        jdbc.sql("""
                INSERT INTO cash_delivery(id,route_load_id,amount,delivered_by,delivered_device_id,
                  received_by,received_device_id,notes)
                SELECT :id,rl.id,:amount,rl.seller_received_by,COALESCE(rl.seller_received_device_id,:deviceId),:receivedBy,:deviceId,:notes
                FROM route_load rl WHERE rl.id=:loadId
                """).param("id", id).param("amount", amount).param("receivedBy", receivedBy)
                .param("deviceId", deviceId).param("notes", notes).param("loadId", routeLoadId).update();
        return jdbc.sql(cashSelect() + " WHERE cd.id=:id").param("id", id)
                .query((rs, row) -> cashRow(rs)).optional().orElseThrow(this::notFound);
    }

    @Override
    public void deleteCashDelivery(UUID routeLoadId, UUID deliveryId) {
        var status = jdbc.sql("SELECT status FROM settlement WHERE route_load_id=:loadId")
                .param("loadId", routeLoadId).query(String.class).optional();
        if (status.filter("CLOSED"::equals).isPresent()) {
            throw new BusinessException("SETTLEMENT_ALREADY_CLOSED",
                    "No se pueden anular entregas de efectivo en una liquidación cerrada.",
                    ErrorCategory.CONFLICT);
        }
        int deleted = jdbc.sql("DELETE FROM cash_delivery WHERE id=:id AND route_load_id=:loadId")
                .param("id", deliveryId).param("loadId", routeLoadId).update();
        if (deleted == 0) {
            throw new BusinessException("CASH_DELIVERY_NOT_FOUND",
                    "No se encontró la entrega de efectivo especificada.",
                    ErrorCategory.NOT_FOUND);
        }
        jdbc.sql("""
                UPDATE settlement SET
                  delivered_cash = COALESCE((SELECT SUM(amount) FROM cash_delivery WHERE route_load_id=:loadId), 0),
                  monetary_difference = expected_cash - COALESCE((SELECT SUM(amount) FROM cash_delivery WHERE route_load_id=:loadId), 0),
                  version = version + 1
                WHERE route_load_id = :loadId
                """).param("loadId", routeLoadId).update();
    }

    @Override
    public void reconcileClosedSettlementCash(UUID routeLoadId) {
        jdbc.sql("""
                UPDATE settlement SET
                  delivered_cash = COALESCE((SELECT SUM(amount) FROM cash_delivery WHERE route_load_id=:loadId), 0),
                  monetary_difference = expected_cash - COALESCE((SELECT SUM(amount) FROM cash_delivery WHERE route_load_id=:loadId), 0),
                  version = version + 1
                WHERE route_load_id = :loadId
                """).param("loadId", routeLoadId).update();
    }

    @Override
    public SettlementView findSettlementByRouteLoadId(UUID routeLoadId) {
        return findOne(routeLoadId);
    }

    @Override
    public List<SettlementView> findAll(Optional<UUID> sellerUserId) {
        return findAll(sellerUserId, Optional.empty(), Optional.empty());
    }

    @Override
    public List<SettlementView> findAll(Optional<UUID> sellerUserId, Optional<LocalDate> from, Optional<LocalDate> to) {
        StringBuilder sql = new StringBuilder(settlementSelect());
        if (sellerUserId.isPresent()) {
            sql.append(" AND EXISTS(SELECT 1 FROM route_assignment ra JOIN seller own ON own.id=ra.seller_id WHERE ra.route_id=s.route_id AND own.user_id=:userId AND ra.valid_from<=rl.planned_date AND (ra.valid_to IS NULL OR ra.valid_to>=rl.planned_date))");
        }
        if (from.isPresent()) {
            sql.append(" AND rl.planned_date >= :from");
        }
        if (to.isPresent()) {
            sql.append(" AND rl.planned_date <= :to");
        }
        sql.append(" ORDER BY rl.load_number DESC, s.calculated_at DESC");
        var query = jdbc.sql(sql.toString());
        if (sellerUserId.isPresent()) query = query.param("userId", sellerUserId.get());
        if (from.isPresent()) query = query.param("from", from.get());
        if (to.isPresent()) query = query.param("to", to.get());
        List<SettlementView> settlements = query.query((rs, row) -> settlementRow(rs)).list();
        if (settlements.isEmpty()) {
            return List.of();
        }

        List<UUID> settlementIds = settlements.stream().map(SettlementView::id).toList();
        List<UUID> loadIds = settlements.stream().map(SettlementView::routeLoadId).toList();

        Map<UUID, List<ItemView>> itemsBySettlement = fetchSettlementItemsBatch(settlementIds);
        Map<UUID, List<CashDeliveryView>> cashByLoad = fetchCashDeliveriesBatch(loadIds);
        Map<UUID, List<SalePriceBreakdown>> breakdownByLoad = fetchSalePriceBreakdownBatch(loadIds);

        return settlements.stream().map(s -> new SettlementView(
                s.id(), s.routeLoadId(), s.loadNumber(), s.routeId(), s.routeCode(),
                s.routeName(), s.sellerName(), s.loadStatus(), s.status(), s.salesTotal(),
                s.salesCash(), s.creditCollectionsCash(),
                s.expectedCash(), s.deliveredCash(), s.verifiedTransfers(), s.appliedCredit(),
                s.monetaryDifference(), s.physicalDifferenceTotal(), s.blockingReasons(), s.calculatedAt(),
                s.closedBy(), s.closedByUsername(), s.closedAt(), s.closeNotes(),
                itemsBySettlement.getOrDefault(s.id(), List.of()),
                cashByLoad.getOrDefault(s.routeLoadId(), List.of()),
                breakdownByLoad.getOrDefault(s.routeLoadId(), List.of())
        )).toList();
    }

    private Map<UUID, List<ItemView>> fetchSettlementItemsBatch(List<UUID> settlementIds) {
        if (settlementIds.isEmpty()) return Map.of();
        var rows = jdbc.sql("""
                SELECT si.settlement_id,si.id,si.product_id,p.code product_code,p.name product_name,
                       si.loaded_units,si.sold_units,si.returned_good_units,si.customer_return_units,
                       si.approved_waste_units,si.physical_difference
                FROM settlement_item si
                JOIN product p ON p.id=si.product_id
                WHERE si.settlement_id IN (:ids) ORDER BY p.name
                """).param("ids", settlementIds).query((rs, row) -> Map.entry(
                rs.getObject("settlement_id", UUID.class),
                new ItemView(rs.getObject("id", UUID.class),
                        rs.getObject("product_id", UUID.class), rs.getString("product_code"), rs.getString("product_name"),
                        rs.getBigDecimal("loaded_units"), rs.getBigDecimal("sold_units"),
                        rs.getBigDecimal("returned_good_units"), rs.getBigDecimal("customer_return_units"),
                        rs.getBigDecimal("approved_waste_units"), rs.getBigDecimal("physical_difference"))
        )).list();
        Map<UUID, List<ItemView>> map = new HashMap<>();
        for (var entry : rows) {
            map.computeIfAbsent(entry.getKey(), k -> new ArrayList<>()).add(entry.getValue());
        }
        return map;
    }

    private Map<UUID, List<CashDeliveryView>> fetchCashDeliveriesBatch(List<UUID> loadIds) {
        if (loadIds.isEmpty()) return Map.of();
        var rows = jdbc.sql(cashSelect() + " WHERE cd.route_load_id IN (:ids) ORDER BY cd.delivered_at")
                .param("ids", loadIds).query((rs, row) -> Map.entry(
                        rs.getObject("route_load_id", UUID.class),
                        cashRow(rs)
                )).list();
        Map<UUID, List<CashDeliveryView>> map = new HashMap<>();
        for (var entry : rows) {
            map.computeIfAbsent(entry.getKey(), k -> new ArrayList<>()).add(entry.getValue());
        }
        return map;
    }

    private Map<UUID, List<SalePriceBreakdown>> fetchSalePriceBreakdownBatch(List<UUID> loadIds) {
        if (loadIds.isEmpty()) return Map.of();
        var rows = jdbc.sql("""
                SELECT rl.id route_load_id, p.id product_id, p.code product_code, p.name product_name,
                       COALESCE(pp.name, p.name) presentation_name, si.unit_price,
                       SUM(si.presentation_quantity) quantity_sold,
                       SUM(si.line_total) total_amount
                FROM route_load rl
                JOIN sale s ON s.route_id = rl.route_id
                JOIN sale_item si ON si.sale_id = s.id
                JOIN product p ON p.id = si.product_id
                LEFT JOIN product_presentation pp ON pp.id = si.presentation_id
                WHERE rl.id IN (:ids)
                  AND s.status = 'CONFIRMED'
                  AND NOT EXISTS (SELECT 1 FROM annulment_request ar WHERE ar.sale_id = s.id AND ar.status = 'APPROVED')
                  AND s.created_at >= rl.started_at
                  AND s.created_at <= COALESCE((SELECT closed_at FROM settlement WHERE route_load_id = rl.id), now())
                GROUP BY rl.id, p.id, p.code, p.name, COALESCE(pp.name, p.name), si.unit_price
                ORDER BY p.name, si.unit_price DESC
                """).param("ids", loadIds)
                .query((rs, row) -> Map.entry(
                        rs.getObject("route_load_id", UUID.class),
                        new SalePriceBreakdown(
                                rs.getObject("product_id", UUID.class),
                                rs.getString("product_code"),
                                rs.getString("product_name"),
                                rs.getString("presentation_name"),
                                rs.getBigDecimal("unit_price"),
                                rs.getBigDecimal("quantity_sold"),
                                rs.getBigDecimal("total_amount")
                        )
                )).list();
        Map<UUID, List<SalePriceBreakdown>> map = new HashMap<>();
        for (var entry : rows) {
            map.computeIfAbsent(entry.getKey(), k -> new ArrayList<>()).add(entry.getValue());
        }
        return map;
    }

    private SettlementView findOne(UUID routeLoadId) {
        var base = jdbc.sql(settlementSelect() + " AND s.route_load_id=:id").param("id", routeLoadId)
                .query((rs, row) -> settlementRow(rs)).optional().orElseThrow(this::notFound);
        return withDetails(syncActiveBlockers(base));
    }

    private SettlementView syncActiveBlockers(SettlementView s) {
        if (!"STARTED".equals(s.loadStatus()) || "CLOSED".equals(s.status())) {
            return s;
        }
        List<String> liveBlockers = blockers(s.routeLoadId());
        if (liveBlockers.equals(s.blockingReasons())) {
            return s;
        }
        String status = !liveBlockers.isEmpty() ? "PENDING"
                : (s.physicalDifferenceTotal().signum() == 0 && s.monetaryDifference().signum() == 0
                ? "BALANCED" : "WITH_DIFFERENCE");
        jdbc.sql("UPDATE settlement SET blocking_reasons=:blockers, status=:status, version=version+1 WHERE id=:id")
                .param("blockers", String.join("\n", liveBlockers))
                .param("status", status)
                .param("id", s.id()).update();
        return new SettlementView(
                s.id(), s.routeLoadId(), s.loadNumber(), s.routeId(), s.routeCode(),
                s.routeName(), s.sellerName(), s.loadStatus(), status, s.salesTotal(),
                s.salesCash(), s.creditCollectionsCash(),
                s.expectedCash(), s.deliveredCash(), s.verifiedTransfers(), s.appliedCredit(),
                s.monetaryDifference(), s.physicalDifferenceTotal(), liveBlockers, s.calculatedAt(),
                s.closedBy(), s.closedByUsername(), s.closedAt(), s.closeNotes(),
                s.items(), s.cashDeliveries(), s.salesByPrice()
        );
    }

    private SettlementView withDetails(SettlementView item) {
        var details = jdbc.sql("""
                SELECT si.*,p.code product_code,p.name product_name FROM settlement_item si
                JOIN product p ON p.id=si.product_id WHERE si.settlement_id=:id ORDER BY p.name
                """).param("id", item.id()).query((rs, row) -> new ItemView(rs.getObject("id", UUID.class),
                rs.getObject("product_id", UUID.class), rs.getString("product_code"), rs.getString("product_name"),
                rs.getBigDecimal("loaded_units"), rs.getBigDecimal("sold_units"),
                rs.getBigDecimal("returned_good_units"), rs.getBigDecimal("customer_return_units"),
                rs.getBigDecimal("approved_waste_units"), rs.getBigDecimal("physical_difference"))).list();
        var cash = jdbc.sql(cashSelect() + " WHERE cd.route_load_id=:id ORDER BY cd.delivered_at")
                .param("id", item.routeLoadId()).query((rs, row) -> cashRow(rs)).list();
        var salesByPrice = jdbc.sql("""
                SELECT p.id product_id, p.code product_code, p.name product_name,
                       COALESCE(pp.name, p.name) presentation_name, si.unit_price,
                       SUM(si.presentation_quantity) quantity_sold,
                       SUM(si.line_total) total_amount
                FROM route_load rl
                JOIN sale s ON s.route_id = rl.route_id
                JOIN sale_item si ON si.sale_id = s.id
                JOIN product p ON p.id = si.product_id
                LEFT JOIN product_presentation pp ON pp.id = si.presentation_id
                WHERE rl.id = :loadId
                  AND s.status = 'CONFIRMED'
                  AND NOT EXISTS (SELECT 1 FROM annulment_request ar WHERE ar.sale_id = s.id AND ar.status = 'APPROVED')
                  AND s.created_at >= rl.started_at
                  AND s.created_at <= COALESCE((SELECT closed_at FROM settlement WHERE route_load_id = rl.id), now())
                GROUP BY p.id, p.code, p.name, COALESCE(pp.name, p.name), si.unit_price
                ORDER BY p.name, si.unit_price DESC
                """).param("loadId", item.routeLoadId())
                .query((rs, row) -> new SalePriceBreakdown(
                        rs.getObject("product_id", UUID.class),
                        rs.getString("product_code"),
                        rs.getString("product_name"),
                        rs.getString("presentation_name"),
                        rs.getBigDecimal("unit_price"),
                        rs.getBigDecimal("quantity_sold"),
                        rs.getBigDecimal("total_amount")
                )).list();
        return new SettlementView(item.id(), item.routeLoadId(), item.loadNumber(), item.routeId(), item.routeCode(),
                item.routeName(), item.sellerName(), item.loadStatus(), item.status(), item.salesTotal(),
                item.salesCash(), item.creditCollectionsCash(),
                item.expectedCash(), item.deliveredCash(), item.verifiedTransfers(), item.appliedCredit(),
                item.monetaryDifference(), item.physicalDifferenceTotal(), item.blockingReasons(), item.calculatedAt(),
                item.closedBy(), item.closedByUsername(), item.closedAt(), item.closeNotes(), details, cash, salesByPrice);
    }

    private String settlementSelect() {
        return """
                SELECT s.*,rl.load_number,rl.status load_status,r.code route_code,r.name route_name,
                  COALESCE(seller.display_name,receiver.username) seller_name,closer.username closed_by_username
                FROM settlement s JOIN route_load rl ON rl.id=s.route_load_id JOIN route r ON r.id=s.route_id
                LEFT JOIN app_user receiver ON receiver.id=rl.seller_received_by LEFT JOIN seller ON seller.user_id=receiver.id
                LEFT JOIN app_user closer ON closer.id=s.closed_by WHERE 1=1
                """;
    }

    private SettlementView settlementRow(ResultSet rs) throws SQLException {
        String rawBlockers = rs.getString("blocking_reasons");
        List<String> blockers = rawBlockers == null || rawBlockers.isBlank() ? List.of() : Arrays.asList(rawBlockers.split("\\n"));
        return new SettlementView(rs.getObject("id", UUID.class), rs.getObject("route_load_id", UUID.class),
                rs.getLong("load_number"), rs.getObject("route_id", UUID.class), rs.getString("route_code"),
                rs.getString("route_name"), rs.getString("seller_name"), rs.getString("load_status"),
                rs.getString("status"), rs.getBigDecimal("sales_total"),
                rs.getBigDecimal("sales_cash"), rs.getBigDecimal("credit_collections_cash"),
                rs.getBigDecimal("expected_cash"),
                rs.getBigDecimal("delivered_cash"), rs.getBigDecimal("verified_transfers"),
                rs.getBigDecimal("applied_credit"), rs.getBigDecimal("monetary_difference"),
                rs.getBigDecimal("physical_difference_total"), blockers,
                rs.getTimestamp("calculated_at").toInstant(), rs.getObject("closed_by", UUID.class),
                rs.getString("closed_by_username"), rs.getTimestamp("closed_at") == null ? null : rs.getTimestamp("closed_at").toInstant(),
                rs.getString("close_notes"), List.of(), List.of(), List.of());
    }

    private String cashSelect() {
        return """
                SELECT cd.*,delivered.username delivered_username,received.username received_username
                FROM cash_delivery cd JOIN app_user delivered ON delivered.id=cd.delivered_by
                JOIN app_user received ON received.id=cd.received_by
                """;
    }

    private CashDeliveryView cashRow(ResultSet rs) throws SQLException {
        return new CashDeliveryView(rs.getObject("id", UUID.class), rs.getBigDecimal("amount"),
                rs.getString("delivered_username"), rs.getString("received_username"), rs.getString("notes"),
                rs.getTimestamp("delivered_at").toInstant());
    }

    private BusinessException notFound() {
        return new BusinessException("SETTLEMENT_LOAD_NOT_FOUND", "No se encontró la carga o liquidación.",
                ErrorCategory.NOT_FOUND);
    }
}
