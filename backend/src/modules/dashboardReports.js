// Report keys are fixed. Never interpolate request parameters into SQL.
function dues(type,party) {
    return `SELECT c.name AS ${party},count(*)::int AS orders,sum(b.outstanding) AS outstanding
        FROM ${type}_orders o JOIN ${type}_balances b USING(id)
        JOIN ${party}s c ON c.id=o.${party}_id
        WHERE o.status NOT IN ('draft','pending_approval') AND b.outstanding>0
        GROUP BY c.id ORDER BY outstanding DESC,c.name`;
}

function inventory(group) {
    const field=group==="warehouse"?"w":"c";
    return `SELECT ${field}.name AS ${group},u.symbol AS unit,count(DISTINCT p.id)::int AS products,
        sum(i.on_hand) AS on_hand,sum(i.reserved) AS reserved,sum(i.available) AS available
        FROM inventory i JOIN products p ON p.id=i.product_id
        JOIN warehouses w ON w.id=i.warehouse_id JOIN categories c ON c.id=p.category_id
        JOIN units u ON u.id=p.unit_id GROUP BY ${field}.id,u.id ORDER BY ${group},unit`;
}

const reports={
    sellers:["sales.read",`WITH shipped AS (
        SELECT i.product_id,sum(f.qty) AS qty FROM shipment_items f
        JOIN sales_order_items i ON i.id=f.order_item_id GROUP BY i.product_id
    ), returned AS (
        SELECT i.product_id,sum(i.qty) AS qty FROM return_items i JOIN returns r ON r.id=i.return_id
        WHERE r.sales_order_id IS NOT NULL GROUP BY i.product_id
    )
    SELECT p.name AS product,p.sku,u.symbol AS unit,s.qty AS shipped,coalesce(r.qty,0) AS returned,
        s.qty-coalesce(r.qty,0) AS net_sold FROM shipped s LEFT JOIN returned r USING(product_id)
        JOIN products p ON p.id=s.product_id JOIN units u ON u.id=p.unit_id
        WHERE s.qty>coalesce(r.qty,0) ORDER BY net_sold DESC,p.sku`],
    categories:["inventory.read",inventory("category")],
    warehouses:["inventory.read",inventory("warehouse")],
    movements:["inventory.read",`SELECT m.created_at::date::text AS date,w.name AS warehouse,
        p.name AS product,p.sku,m.kind AS type,m.on_hand_delta AS physical_change,
        m.reserved_delta AS reserved_change,u.symbol AS unit,m.reference,m.reason
        FROM stock_movements m JOIN inventory i ON i.id=m.inventory_id
        JOIN products p ON p.id=i.product_id JOIN units u ON u.id=p.unit_id
        JOIN warehouses w ON w.id=i.warehouse_id ORDER BY m.created_at DESC,m.id DESC`],
    customers:["sales.read",dues("sales","customer")],
    suppliers:["purchases.read",dues("purchase","supplier")]
};

module.exports=reports;
