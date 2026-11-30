-- Migration V56: Performance indexes for period-filtered dashboard aggregations, sales, loads, and settlements

CREATE INDEX IF NOT EXISTS idx_sale_created_at_desc
    ON sale (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_settlement_calculated_at_desc
    ON settlement (calculated_at DESC);

CREATE INDEX IF NOT EXISTS idx_route_load_planned_date_desc
    ON route_load (planned_date DESC, load_number DESC);
