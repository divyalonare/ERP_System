-- Live balances drive reminders. Keep only the most recent acknowledgement.
CREATE TABLE payment_reminder_reads (
    user_id bigint NOT NULL REFERENCES users,
    side text NOT NULL CHECK(side IN ('customer','supplier')),
    order_id bigint NOT NULL,
    read_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(user_id,side,order_id)
);

CREATE VIEW pending_payments AS
SELECT 'customer'::text AS side,o.id AS order_id,o.order_no,b.outstanding
FROM sales_orders o JOIN sales_balances b USING(id)
WHERE o.status <> 'draft' AND b.outstanding>0
UNION ALL
SELECT 'supplier',o.id,o.order_no,b.outstanding
FROM purchase_orders o JOIN purchase_balances b USING(id)
WHERE o.status NOT IN ('draft','pending_approval') AND b.outstanding>0;
