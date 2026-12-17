CREATE TABLE warehouses (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    name text UNIQUE NOT NULL,
    address text,
    is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE inventory (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    warehouse_id bigint NOT NULL REFERENCES warehouses,
    product_id bigint NOT NULL REFERENCES products,
    on_hand quantity NOT NULL DEFAULT 0,
    reserved quantity NOT NULL DEFAULT 0,
    available numeric(16,3) GENERATED ALWAYS AS (on_hand - reserved) STORED,
    CHECK (reserved <= on_hand),
    UNIQUE(warehouse_id,product_id)
);
CREATE TABLE stock_movements (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    inventory_id bigint NOT NULL REFERENCES inventory,
    kind text NOT NULL CHECK (kind IN ('purchase','reserve','release','ship','adjust','damage','loss','transfer_out','transfer_in','sales_return','purchase_return')),
    on_hand_delta numeric(16,3) NOT NULL,
    reserved_delta numeric(16,3) NOT NULL,
    reference text NOT NULL,
    actor_id bigint REFERENCES users,
    reason text,
    UNIQUE(kind, reference, inventory_id),
    CHECK (on_hand_delta <> 0 OR reserved_delta <> 0)
);
CREATE INDEX movement_history ON stock_movements(inventory_id,created_at DESC);
CREATE TABLE stock_transfers (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    transfer_no text NOT NULL UNIQUE,
    source_id bigint NOT NULL REFERENCES warehouses,
    destination_id bigint NOT NULL REFERENCES warehouses,
    status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','in_transit','received','cancelled')),
    approved_by bigint REFERENCES users,
    CHECK(source_id <> destination_id)
);
CREATE TABLE stock_transfer_items (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    transfer_id bigint NOT NULL REFERENCES stock_transfers,
    product_id bigint NOT NULL REFERENCES products,
    qty quantity NOT NULL CHECK (qty > 0),
    UNIQUE(transfer_id,product_id)
);
CREATE VIEW low_stock AS
SELECT i.*, p.minimum_stock FROM inventory i JOIN products p ON p.id=i.product_id
WHERE p.is_active AND i.available <= p.minimum_stock;
