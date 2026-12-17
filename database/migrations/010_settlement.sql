CREATE FUNCTION check_payment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE balance numeric;
        state text;
BEGIN
    IF NEW.purchase_order_id IS NOT NULL THEN
        SELECT status INTO STRICT state FROM purchase_orders WHERE id=NEW.purchase_order_id FOR UPDATE;
        SELECT outstanding INTO balance FROM purchase_balances WHERE id=NEW.purchase_order_id;
    ELSE
        SELECT status INTO STRICT state FROM sales_orders WHERE id=NEW.sales_order_id FOR UPDATE;
        SELECT outstanding INTO balance FROM sales_balances WHERE id=NEW.sales_order_id;
    END IF;
    IF state IN ('draft','pending_approval') OR NEW.amount>balance THEN
        RAISE EXCEPTION 'Order not payable or amount exceeds outstanding balance';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER check_payment BEFORE INSERT ON payments FOR EACH ROW EXECUTE FUNCTION check_payment();

CREATE FUNCTION post_return() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE header returns%ROWTYPE;
        wh bigint;
        fulfilled numeric;
        returned numeric;
        value_returned numeric;
        paid_left numeric;
        line_value numeric;
BEGIN
    SELECT * INTO STRICT header FROM returns WHERE id=NEW.return_id;
    IF header.sales_order_id IS NOT NULL THEN
        SELECT warehouse_id INTO STRICT wh FROM sales_orders WHERE id=header.sales_order_id FOR UPDATE;
        SELECT sum(f.qty), max(i.line_total/i.qty) INTO fulfilled,line_value
        FROM sales_order_items i JOIN shipment_items f ON f.order_item_id=i.id
        WHERE i.order_id=header.sales_order_id AND i.product_id=NEW.product_id;
        SELECT sum(i.qty),sum(i.amount) INTO returned,value_returned
        FROM return_items i JOIN returns h ON h.id=i.return_id
        WHERE h.sales_order_id=header.sales_order_id AND i.product_id=NEW.product_id;
        SELECT paid-refunded INTO paid_left FROM sales_balances WHERE id=header.sales_order_id;
    ELSE
        SELECT warehouse_id INTO STRICT wh FROM purchase_orders WHERE id=header.purchase_order_id FOR UPDATE;
        SELECT sum(f.qty), max(i.line_total/i.qty) INTO fulfilled,line_value
        FROM purchase_order_items i JOIN goods_receipt_items f ON f.order_item_id=i.id
        WHERE i.order_id=header.purchase_order_id AND i.product_id=NEW.product_id;
        SELECT sum(i.qty),sum(i.amount) INTO returned,value_returned
        FROM return_items i JOIN returns h ON h.id=i.return_id
        WHERE h.purchase_order_id=header.purchase_order_id AND i.product_id=NEW.product_id;
        SELECT paid-refunded INTO paid_left FROM purchase_balances WHERE id=header.purchase_order_id;
    END IF;
    IF fulfilled IS NULL OR returned>fulfilled OR value_returned>round(line_value*returned,2)
        OR (NEW.settlement='refund' AND paid_left<0)
        THEN RAISE EXCEPTION 'Invalid returned quantity, value or refund'; END IF;
    IF header.purchase_order_id IS NOT NULL THEN
        PERFORM move_stock(wh,NEW.product_id,'purchase_return',-NEW.qty,0,NEW.id::text,header.actor_id,header.reason);
    ELSIF NEW.resalable THEN
        PERFORM move_stock(wh,NEW.product_id,'sales_return',NEW.qty,0,NEW.id::text,header.actor_id,header.reason);
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER post_return AFTER INSERT ON return_items FOR EACH ROW EXECUTE FUNCTION post_return();

CREATE FUNCTION reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Posted records in % are immutable',TG_TABLE_NAME;
END $$;
DO $$
DECLARE tbl text;
BEGIN
    FOREACH tbl IN ARRAY ARRAY['activity_logs','stock_movements','goods_receipts','goods_receipt_items',
        'shipments','shipment_items','payments','returns','return_items'] LOOP
        EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_change()',tbl);
    END LOOP;
END $$;
