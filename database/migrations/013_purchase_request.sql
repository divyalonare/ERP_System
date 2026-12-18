-- Keep generated PO numbers independent from client retry identifiers.
ALTER TABLE purchase_orders ADD COLUMN request_id uuid UNIQUE;
