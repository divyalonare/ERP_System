-- Every inventory change starts with a movement. A failed balance check
-- rolls back the movement and the business operation that requested it.
CREATE FUNCTION apply_movement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE inventory SET on_hand=on_hand+NEW.on_hand_delta,
                         reserved=reserved+NEW.reserved_delta
    WHERE id=NEW.inventory_id;
    RETURN NEW;
END $$;
CREATE TRIGGER apply_movement AFTER INSERT ON stock_movements
FOR EACH ROW EXECUTE FUNCTION apply_movement();

CREATE FUNCTION move_stock(wh bigint, product bigint, movement text, physical numeric,
                           allocation numeric, ref text, actor bigint DEFAULT NULL,
                           note text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO inventory(warehouse_id,product_id) VALUES(wh,product)
    ON CONFLICT DO NOTHING;
    INSERT INTO stock_movements(inventory_id,kind,on_hand_delta,reserved_delta,reference,actor_id,reason)
    SELECT id,movement,physical,allocation,ref,actor,note FROM inventory
    WHERE warehouse_id=wh AND product_id=product;
END $$;

CREATE FUNCTION adjust_stock(wh bigint, product bigint, delta numeric, movement text,
                             ref text, actor bigint, note text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF movement NOT IN ('adjust','loss','damage') OR
       (movement <> 'adjust' AND delta >= 0) OR coalesce(btrim(note),'')='' THEN
        RAISE EXCEPTION 'Invalid adjustment type, quantity or reason';
    END IF;
    PERFORM move_stock(wh,product,movement,delta,0,ref,actor,note);
END $$;

CREATE FUNCTION protect_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='INSERT' AND NEW.on_hand=0 AND NEW.reserved=0 THEN RETURN NEW; END IF;
    IF TG_OP='UPDATE' AND pg_trigger_depth()>1 AND
       (NEW.id,NEW.warehouse_id,NEW.product_id)=(OLD.id,OLD.warehouse_id,OLD.product_id)
       THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Use stock movements to change inventory';
END $$;
CREATE TRIGGER protect_stock BEFORE INSERT OR UPDATE OR DELETE ON inventory
FOR EACH ROW EXECUTE FUNCTION protect_stock();

CREATE FUNCTION edit_lines() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_status text;
BEGIN
    IF TG_TABLE_NAME='stock_transfer_items' THEN
        IF TG_OP='UPDATE' AND NEW.transfer_id<>OLD.transfer_id THEN RAISE EXCEPTION 'Cannot move lines'; END IF;
        SELECT status INTO parent_status FROM stock_transfers
        WHERE id=coalesce(NEW.transfer_id,OLD.transfer_id) FOR UPDATE;
        IF parent_status='pending' THEN RETURN coalesce(NEW,OLD); END IF;
    ELSE
        IF TG_OP='UPDATE' AND NEW.order_id<>OLD.order_id THEN RAISE EXCEPTION 'Cannot move lines'; END IF;
        EXECUTE format('SELECT status FROM %I WHERE id=$1 FOR UPDATE',TG_ARGV[0])
            INTO parent_status USING coalesce(NEW.order_id,OLD.order_id);
        IF parent_status='draft' THEN RETURN coalesce(NEW,OLD); END IF;
    END IF;
    RAISE EXCEPTION 'Document lines are locked';
END $$;
CREATE TRIGGER edit_lines BEFORE INSERT OR UPDATE OR DELETE ON sales_order_items
FOR EACH ROW EXECUTE FUNCTION edit_lines('sales_orders');
CREATE TRIGGER edit_lines BEFORE INSERT OR UPDATE OR DELETE ON purchase_order_items
FOR EACH ROW EXECUTE FUNCTION edit_lines('purchase_orders');
CREATE TRIGGER edit_lines BEFORE INSERT OR UPDATE OR DELETE ON stock_transfer_items
FOR EACH ROW EXECUTE FUNCTION edit_lines();

CREATE FUNCTION transfer_status() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE item record;
BEGIN
    IF TG_OP='INSERT' THEN
        IF NEW.status<>'pending' THEN RAISE EXCEPTION 'Start transfer in pending'; END IF;
        RETURN NEW;
    END IF;
    IF (NEW.source_id,NEW.destination_id,NEW.transfer_no)<>(OLD.source_id,OLD.destination_id,OLD.transfer_no)
       THEN RAISE EXCEPTION 'Transfer route is fixed'; END IF;
    IF OLD.status=NEW.status THEN RETURN NEW; END IF;
    IF OLD.status IN ('pending','approved') AND NEW.status='cancelled' THEN RETURN NEW; END IF;
    IF OLD.status='pending' AND NEW.status='approved' AND NEW.approved_by IS NOT NULL
       AND EXISTS (SELECT FROM stock_transfer_items WHERE transfer_id=NEW.id) THEN RETURN NEW; END IF;
    IF (OLD.status,NEW.status) NOT IN (('approved','in_transit'),('in_transit','received'))
       THEN RAISE EXCEPTION 'Invalid transfer transition or missing approval'; END IF;
    FOR item IN SELECT * FROM stock_transfer_items WHERE transfer_id=NEW.id ORDER BY product_id LOOP
        IF NEW.status='in_transit' THEN
            PERFORM move_stock(NEW.source_id,item.product_id,'transfer_out',-item.qty,0,NEW.transfer_no,NEW.approved_by);
        ELSE
            PERFORM move_stock(NEW.destination_id,item.product_id,'transfer_in',item.qty,0,NEW.transfer_no,NEW.approved_by);
        END IF;
    END LOOP;
    RETURN NEW;
END $$;
CREATE TRIGGER transfer_status BEFORE INSERT OR UPDATE ON stock_transfers
FOR EACH ROW EXECUTE FUNCTION transfer_status();
