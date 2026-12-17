CREATE SEQUENCE purchase_numbers;
CREATE TABLE purchase_orders (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    order_no text NOT NULL UNIQUE DEFAULT 'PO-' || nextval('purchase_numbers'),
    supplier_id bigint NOT NULL REFERENCES suppliers,
    warehouse_id bigint NOT NULL REFERENCES warehouses,
    order_date date NOT NULL DEFAULT current_date,
    expected_delivery date,
    approved_by bigint REFERENCES users,
    created_by bigint REFERENCES users,
    status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','pending_approval','approved','partially_received','received','cancelled'))
);
CREATE TABLE purchase_order_items (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    order_id bigint NOT NULL REFERENCES purchase_orders,
    product_id bigint NOT NULL REFERENCES products,
    qty quantity NOT NULL CHECK (qty > 0),
    unit_price money_amount NOT NULL,
    discount money_amount NOT NULL DEFAULT 0 CHECK(discount <= round(qty * unit_price,2)),
    tax money_amount NOT NULL DEFAULT 0,
    line_total numeric(18,2) GENERATED ALWAYS AS (round(qty * unit_price,2) - discount + tax) STORED,
    UNIQUE(order_id,product_id),
    UNIQUE(order_id,id)
);
CREATE TABLE goods_receipts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    reference text UNIQUE NOT NULL,
    order_id bigint NOT NULL REFERENCES purchase_orders,
    actor_id bigint REFERENCES users,
    received_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(order_id,id)
);
CREATE TABLE goods_receipt_items (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    order_id bigint NOT NULL,
    document_id bigint NOT NULL,
    order_item_id bigint NOT NULL,
    qty quantity NOT NULL CHECK (qty > 0),
    FOREIGN KEY(order_id, document_id) REFERENCES goods_receipts(order_id,id),
    FOREIGN KEY(order_id, order_item_id) REFERENCES purchase_order_items(order_id,id),
    UNIQUE(document_id,order_item_id)
);
