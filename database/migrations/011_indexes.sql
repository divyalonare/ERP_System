CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at=clock_timestamp();
    RETURN NEW;
END $$;

-- Add timestamps and foreign-key lookup indexes only to ERP tables.
DO $$
DECLARE tbl regclass;
        fk record;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['users'::regclass,
        'roles'::regclass,
        'permissions'::regclass,
        'user_roles'::regclass,
        'role_permissions'::regclass,
        'notifications'::regclass,
        'activity_logs'::regclass,
        'categories'::regclass,
        'units'::regclass,
        'products'::regclass,
        'suppliers'::regclass,
        'customers'::regclass,
        'warehouses'::regclass,
        'inventory'::regclass,
        'stock_movements'::regclass,
        'stock_transfers'::regclass,
        'stock_transfer_items'::regclass,
        'purchase_orders'::regclass,
        'purchase_order_items'::regclass,
        'goods_receipts'::regclass,
        'goods_receipt_items'::regclass,
        'sales_orders'::regclass,
        'sales_order_items'::regclass,
        'shipments'::regclass,
        'shipment_items'::regclass,
        'payments'::regclass,
        'returns'::regclass,
        'return_items'::regclass] LOOP
        EXECUTE format('CREATE TRIGGER stamp BEFORE UPDATE ON %s FOR EACH ROW EXECUTE FUNCTION set_updated_at()',tbl);
        FOR fk IN SELECT DISTINCT a.attname FROM pg_constraint c JOIN pg_attribute a
            ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
            WHERE c.conrelid=tbl AND c.contype='f' AND NOT EXISTS (
                SELECT FROM pg_index WHERE indrelid=tbl AND indkey[0]=a.attnum AND indpred IS NULL)
        LOOP
            EXECUTE format('CREATE INDEX ON %s (%I)',tbl,fk.attname);
        END LOOP;
    END LOOP;
END $$;
CREATE INDEX purchase_dates ON purchase_orders(order_date);
CREATE INDEX sales_dates ON sales_orders(order_date);
CREATE INDEX payment_dates ON payments(paid_at);
