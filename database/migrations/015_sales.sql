ALTER TABLE sales_orders
    ADD COLUMN request_id uuid UNIQUE,
    ADD COLUMN confirmed_by bigint REFERENCES users,
    ADD COLUMN cancelled_by bigint REFERENCES users,
    ADD COLUMN invoice_snapshot jsonb;
CREATE SEQUENCE invoice_numbers;

-- Attribute stock reservations and releases to the operator of the transition.
CREATE OR REPLACE FUNCTION sales_status() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE item record;
BEGIN
    IF TG_OP='INSERT' THEN
        IF NEW.status<>'draft' THEN RAISE EXCEPTION 'Create orders in draft'; END IF;
        RETURN NEW;
    END IF;
    IF NEW.order_no<>OLD.order_no OR (OLD.status<>'draft' AND
       (NEW.warehouse_id,NEW.customer_id)<>(OLD.warehouse_id,OLD.customer_id))
       THEN RAISE EXCEPTION 'Cannot change order identity'; END IF;
    IF OLD.status=NEW.status THEN RETURN NEW; END IF;
    IF NEW.status IN ('partially_shipped','shipped') AND pg_trigger_depth()>1 THEN RETURN NEW; END IF;
    IF NEW.status='cancelled' AND OLD.status IN ('draft','confirmed','processing','partially_shipped') THEN
        IF OLD.status<>'draft' THEN
            FOR item IN SELECT i.product_id,i.qty-coalesce(sum(s.qty),0) AS remaining
                FROM sales_order_items i LEFT JOIN shipment_items s ON s.order_item_id=i.id
                WHERE i.order_id=NEW.id GROUP BY i.id ORDER BY i.product_id LOOP
                IF item.remaining>0 THEN
                    PERFORM move_stock(OLD.warehouse_id,item.product_id,'release',0,-item.remaining,OLD.order_no,NEW.cancelled_by);
                END IF;
            END LOOP;
        END IF;
        RETURN NEW;
    END IF;
    IF NOT EXISTS(SELECT FROM sales_order_items WHERE order_id=NEW.id)
        THEN RAISE EXCEPTION 'Order has no lines'; END IF;
    IF OLD.status='draft' AND NEW.status='confirmed' THEN
        FOR item IN SELECT * FROM sales_order_items WHERE order_id=NEW.id ORDER BY product_id LOOP
            PERFORM move_stock(NEW.warehouse_id,item.product_id,'reserve',0,item.qty,NEW.order_no,coalesce(NEW.confirmed_by,NEW.created_by));
        END LOOP;
        RETURN NEW;
    END IF;
    IF (OLD.status,NEW.status) IN (('confirmed','processing'),('shipped','delivered')) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Invalid sales transition from % to %',OLD.status,NEW.status;
END $$;
