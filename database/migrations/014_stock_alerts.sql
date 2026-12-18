ALTER TABLE stock_transfers
    ADD COLUMN created_by bigint REFERENCES users,
    ADD COLUMN dispatched_by bigint REFERENCES users,
    ADD COLUMN received_by bigint REFERENCES users;

-- Keep the operator of each stock movement separate from the approver.
CREATE OR REPLACE FUNCTION transfer_status() RETURNS trigger LANGUAGE plpgsql AS $$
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
            PERFORM move_stock(NEW.source_id,item.product_id,'transfer_out',-item.qty,0,NEW.transfer_no,NEW.dispatched_by);
        ELSE
            PERFORM move_stock(NEW.destination_id,item.product_id,'transfer_in',item.qty,0,NEW.transfer_no,NEW.received_by);
        END IF;
    END LOOP;
    RETURN NEW;
END $$;

CREATE FUNCTION send_stock_alert(stock_id bigint) RETURNS void LANGUAGE sql AS $$
    INSERT INTO notifications(user_id,kind,message,entity_id)
    SELECT DISTINCT u.id,'low_stock',
        format('%s at %s: %s %s available (minimum %s).',p.name,w.name,
               trim_scale(i.available),unit.symbol,trim_scale(p.minimum_stock)), i.id
    FROM inventory i JOIN warehouses w ON w.id=i.warehouse_id
    JOIN products p ON p.id=i.product_id JOIN units unit ON unit.id=p.unit_id
    CROSS JOIN users u JOIN user_roles ur ON ur.user_id=u.id
    JOIN role_permissions rp ON rp.role_id=ur.role_id
    JOIN permissions perm ON perm.id=rp.permission_id
    WHERE i.id=stock_id AND p.is_active AND u.is_active
      AND perm.code IN ('inventory.adjust','dashboard.full')
$$;

CREATE FUNCTION check_stock_alert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE threshold quantity;
BEGIN
    IF TG_TABLE_NAME='products' THEN
        PERFORM send_stock_alert(i.id) FROM inventory i WHERE i.product_id=NEW.id
            AND i.available<=NEW.minimum_stock AND (NOT OLD.is_active OR i.available>OLD.minimum_stock);
    ELSE
        SELECT minimum_stock INTO threshold FROM products WHERE id=NEW.product_id AND is_active;
        -- Alert once on crossing the threshold or when initial stock starts low.
        IF NEW.available<=threshold AND (OLD.available>threshold OR
           (OLD.on_hand=0 AND NOT EXISTS (SELECT FROM stock_movements
                WHERE inventory_id=NEW.id OFFSET 1))) THEN
            PERFORM send_stock_alert(NEW.id);
        END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER inventory_alert AFTER UPDATE ON inventory
FOR EACH ROW EXECUTE FUNCTION check_stock_alert();
CREATE TRIGGER threshold_alert AFTER UPDATE OF minimum_stock,is_active ON products
FOR EACH ROW WHEN (NEW.is_active) EXECUTE FUNCTION check_stock_alert();
