CREATE TABLE payment_receipts (
    payment_id bigint PRIMARY KEY REFERENCES payments,
    party text NOT NULL
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON payment_receipts
    FOR EACH ROW EXECUTE FUNCTION reject_change();

CREATE FUNCTION receipt_party(p payments) RETURNS text LANGUAGE sql STABLE AS $$
    SELECT c.name FROM sales_orders o JOIN customers c ON c.id=o.customer_id WHERE o.id=p.sales_order_id
    UNION ALL
    SELECT s.name FROM purchase_orders o JOIN suppliers s ON s.id=o.supplier_id WHERE o.id=p.purchase_order_id
$$;

INSERT INTO payment_receipts SELECT p.id,receipt_party(p) FROM payments p;

CREATE FUNCTION save_payment_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO payment_receipts VALUES(NEW.id,receipt_party(NEW));
    RETURN NEW;
END $$;
CREATE TRIGGER save_payment_receipt AFTER INSERT ON payments FOR EACH ROW EXECUTE FUNCTION save_payment_receipt();
