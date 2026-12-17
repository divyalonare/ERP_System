CREATE TABLE payments (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    reference text NOT NULL UNIQUE,
    purchase_order_id bigint REFERENCES purchase_orders,
    sales_order_id bigint REFERENCES sales_orders,
    CHECK(num_nonnulls(purchase_order_id,sales_order_id)=1),
    amount money_amount NOT NULL CHECK(amount > 0),
    method text NOT NULL CHECK(method IN ('cash','bank_transfer','upi','cheque')),
    paid_at timestamptz NOT NULL DEFAULT now(),
    actor_id bigint REFERENCES users
);
CREATE TABLE returns (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    reference text NOT NULL UNIQUE,
    purchase_order_id bigint REFERENCES purchase_orders,
    sales_order_id bigint REFERENCES sales_orders,
    CHECK(num_nonnulls(purchase_order_id,sales_order_id)=1),
    reason text NOT NULL CHECK(btrim(reason) <> ''),
    actor_id bigint REFERENCES users
);
CREATE TABLE return_items (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    return_id bigint NOT NULL REFERENCES returns,
    product_id bigint NOT NULL REFERENCES products,
    qty quantity NOT NULL CHECK(qty > 0),
    resalable boolean NOT NULL DEFAULT false,
    settlement text NOT NULL DEFAULT 'credit' CHECK(settlement IN ('credit','refund')),
    amount money_amount NOT NULL,
    UNIQUE(return_id,product_id)
);

CREATE VIEW purchase_balances AS
WITH totals AS (
    SELECT o.id, coalesce(sum(CASE WHEN o.status='cancelled'
        THEN round(i.line_total * coalesce(f.fulfilled,0) / i.qty,2)
        ELSE i.line_total END),0) AS total
    FROM purchase_orders o LEFT JOIN purchase_order_items i ON i.order_id=o.id
    LEFT JOIN (SELECT order_item_id,sum(qty) AS fulfilled FROM goods_receipt_items
               GROUP BY order_item_id) f ON f.order_item_id=i.id
    GROUP BY o.id
), ledger AS (
    SELECT t.*, coalesce(p.paid,0) AS paid, coalesce(r.credit,0) AS credit,
           coalesce(r.refunded,0) AS refunded
    FROM totals t
    LEFT JOIN (SELECT purchase_order_id AS id,sum(amount) AS paid FROM payments GROUP BY 1) p USING(id)
    LEFT JOIN (SELECT h.purchase_order_id AS id,
                      sum(i.amount) FILTER(WHERE settlement='credit') AS credit,
                      sum(i.amount) FILTER(WHERE settlement='refund') AS refunded
               FROM returns h JOIN return_items i ON i.return_id=h.id GROUP BY 1) r USING(id)
)
SELECT *, greatest(total-paid-credit,0) AS outstanding,
       greatest(paid+credit-total,0) AS excess_credit,
       CASE WHEN total <= paid+credit THEN 'paid'
            WHEN paid=0 THEN 'unpaid' ELSE 'partially_paid' END AS payment_status
FROM ledger;

CREATE VIEW sales_balances AS
WITH totals AS (
    SELECT o.id, coalesce(sum(CASE WHEN o.status='cancelled'
        THEN round(i.line_total * coalesce(f.fulfilled,0) / i.qty,2)
        ELSE i.line_total END),0) AS total
    FROM sales_orders o LEFT JOIN sales_order_items i ON i.order_id=o.id
    LEFT JOIN (SELECT order_item_id,sum(qty) AS fulfilled FROM shipment_items
               GROUP BY order_item_id) f ON f.order_item_id=i.id
    GROUP BY o.id
), ledger AS (
    SELECT t.*, coalesce(p.paid,0) AS paid, coalesce(r.credit,0) AS credit,
           coalesce(r.refunded,0) AS refunded
    FROM totals t
    LEFT JOIN (SELECT sales_order_id AS id,sum(amount) AS paid FROM payments GROUP BY 1) p USING(id)
    LEFT JOIN (SELECT h.sales_order_id AS id,
                      sum(i.amount) FILTER(WHERE settlement='credit') AS credit,
                      sum(i.amount) FILTER(WHERE settlement='refund') AS refunded
               FROM returns h JOIN return_items i ON i.return_id=h.id GROUP BY 1) r USING(id)
)
SELECT *, greatest(total-paid-credit,0) AS outstanding,
       greatest(paid+credit-total,0) AS excess_credit,
       CASE WHEN total <= paid+credit THEN 'paid'
            WHEN paid=0 THEN 'unpaid' ELSE 'partially_paid' END AS payment_status
FROM ledger;
