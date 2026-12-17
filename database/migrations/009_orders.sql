CREATE FUNCTION purchase_status() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE item record;
BEGIN
    IF TG_OP='INSERT' THEN
        IF NEW.status<>'draft' THEN RAISE EXCEPTION 'Create orders in draft'; END IF;
        RETURN NEW;
    END IF;
    IF NEW.order_no<>OLD.order_no OR (OLD.status<>'draft' AND
       (NEW.warehouse_id,NEW.supplier_id)<>(OLD.warehouse_id,OLD.supplier_id))
       THEN RAISE EXCEPTION 'Cannot change order identity'; END IF;
    IF OLD.status=NEW.status THEN RETURN NEW; END IF;
    IF NEW.status IN ('partially_received','received') AND pg_trigger_depth()>1 THEN RETURN NEW; END IF;
    IF NEW.status='cancelled' AND OLD.status IN ('draft','pending_approval','approved','partially_received') THEN
        RETURN NEW;
    END IF;
    IF NOT EXISTS(SELECT FROM purchase_order_items WHERE order_id=NEW.id)
        THEN RAISE EXCEPTION 'Order has no lines'; END IF;
    IF OLD.status='draft' AND NEW.status='pending_approval' THEN RETURN NEW; END IF;
    IF OLD.status='pending_approval' AND NEW.status='approved' AND NEW.approved_by IS NOT NULL
        THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Invalid purchase transition from % to %',OLD.status,NEW.status;
END $$;
CREATE TRIGGER purchase_status BEFORE INSERT OR UPDATE ON purchase_orders
FOR EACH ROW EXECUTE FUNCTION purchase_status();

-- Serialize fulfilment against the parent order before checking cumulative quantity.
CREATE FUNCTION post_goods_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent purchase_orders%ROWTYPE;
        item purchase_order_items%ROWTYPE;
        actor bigint;
BEGIN
    SELECT * INTO STRICT parent FROM purchase_orders WHERE id=NEW.order_id FOR UPDATE;
    IF parent.status NOT IN ('approved','partially_received','received')
        THEN RAISE EXCEPTION 'Order cannot be fulfilled in this status'; END IF;
    SELECT * INTO STRICT item FROM purchase_order_items WHERE id=NEW.order_item_id AND order_id=parent.id;
    IF (SELECT sum(qty) FROM goods_receipt_items WHERE order_item_id=item.id)>item.qty
        THEN RAISE EXCEPTION 'Quantity exceeds outstanding order line'; END IF;
    SELECT actor_id INTO actor FROM goods_receipts WHERE id=NEW.document_id;
    PERFORM move_stock(parent.warehouse_id,item.product_id,'purchase',NEW.qty,0,NEW.id::text,actor);
    UPDATE purchase_orders SET status=CASE WHEN EXISTS(
        SELECT FROM purchase_order_items i WHERE i.order_id=parent.id
        AND i.qty > (SELECT coalesce(sum(qty),0) FROM goods_receipt_items WHERE order_item_id=i.id)
    ) THEN 'partially_received' ELSE 'received' END WHERE id=parent.id;
    RETURN NEW;
END $$;
CREATE TRIGGER post_goods_receipt AFTER INSERT ON goods_receipt_items
FOR EACH ROW EXECUTE FUNCTION post_goods_receipt();


CREATE FUNCTION sales_status() RETURNS trigger LANGUAGE plpgsql AS $$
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
                    PERFORM move_stock(OLD.warehouse_id,item.product_id,'release',0,-item.remaining,OLD.order_no);
                END IF;
            END LOOP;
        END IF;
        RETURN NEW;
    END IF;
    IF NOT EXISTS(SELECT FROM sales_order_items WHERE order_id=NEW.id)
        THEN RAISE EXCEPTION 'Order has no lines'; END IF;
    IF OLD.status='draft' AND NEW.status='confirmed' THEN
        FOR item IN SELECT * FROM sales_order_items WHERE order_id=NEW.id ORDER BY product_id LOOP
            PERFORM move_stock(NEW.warehouse_id,item.product_id,'reserve',0,item.qty,NEW.order_no,NEW.created_by);
        END LOOP;
        RETURN NEW;
    END IF;
    IF (OLD.status,NEW.status) IN (('confirmed','processing'),('shipped','delivered')) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Invalid sales transition from % to %',OLD.status,NEW.status;
END $$;
CREATE TRIGGER sales_status BEFORE INSERT OR UPDATE ON sales_orders
FOR EACH ROW EXECUTE FUNCTION sales_status();

-- Serialize fulfilment against the parent order before checking cumulative quantity.
CREATE FUNCTION post_shipment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent sales_orders%ROWTYPE;
        item sales_order_items%ROWTYPE;
        actor bigint;
BEGIN
    SELECT * INTO STRICT parent FROM sales_orders WHERE id=NEW.order_id FOR UPDATE;
    IF parent.status NOT IN ('confirmed','processing','partially_shipped','shipped')
        THEN RAISE EXCEPTION 'Order cannot be fulfilled in this status'; END IF;
    SELECT * INTO STRICT item FROM sales_order_items WHERE id=NEW.order_item_id AND order_id=parent.id;
    IF (SELECT sum(qty) FROM shipment_items WHERE order_item_id=item.id)>item.qty
        THEN RAISE EXCEPTION 'Quantity exceeds outstanding order line'; END IF;
    SELECT actor_id INTO actor FROM shipments WHERE id=NEW.document_id;
    PERFORM move_stock(parent.warehouse_id,item.product_id,'ship',-NEW.qty,-NEW.qty,NEW.id::text,actor);
    UPDATE sales_orders SET status=CASE WHEN EXISTS(
        SELECT FROM sales_order_items i WHERE i.order_id=parent.id
        AND i.qty > (SELECT coalesce(sum(qty),0) FROM shipment_items WHERE order_item_id=i.id)
    ) THEN 'partially_shipped' ELSE 'shipped' END WHERE id=parent.id;
    RETURN NEW;
END $$;
CREATE TRIGGER post_shipment AFTER INSERT ON shipment_items
FOR EACH ROW EXECUTE FUNCTION post_shipment();

