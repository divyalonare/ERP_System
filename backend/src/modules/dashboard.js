const router = require("express").Router();
const pool = require("../config/db");
const authenticate = require("../middleware/authenticate");
const authorize = require("../middleware/authorize");

const reports = require("./dashboardReports");
const inventory = `
    SELECT p.sku, p.name AS product, w.name AS warehouse, i.on_hand, i.reserved,
           i.available, p.minimum_stock
    FROM inventory i JOIN products p ON p.id=i.product_id
    JOIN warehouses w ON w.id=i.warehouse_id`;

// Identifiers come exclusively from the two fixed order types below.
function orders(type) {
    const party = type === "sales" ? "customer" : "supplier";
    return `SELECT o.order_no, o.order_date::text AS date, c.name AS party, o.status,
                   b.total, b.outstanding, b.payment_status, '${type}' AS type
            FROM ${type}_orders o JOIN ${type}_balances b USING(id)
            JOIN ${party}s c ON c.id=o.${party}_id`;
}

async function rows(sql, params = []) {
    return (await pool.query(sql, params)).rows;
}

for (const [key,[permission,sql]] of Object.entries(reports)) {
    router.get("/dashboard/reports/"+key,authenticate,authorize("dashboard.full",permission),async(req,res)=>{
        res.set("Cache-Control","no-store").json(await rows(sql));
    });
}

for (const [name,permission,query] of [
    ["sales","sales.read",orders("sales")+" ORDER BY date DESC,order_no"],
    ["purchases","purchases.read",orders("purchase")+" ORDER BY date DESC,order_no"],
    ["inventory","inventory.read",inventory+" ORDER BY w.name,p.name"]
]) {
    router.get("/reports/"+name,authenticate,authorize("reports.read","dashboard.full",permission),async(req,res)=>{
        res.set("Cache-Control","no-store").json(await rows(query));
    });
}

router.get("/dashboard", authenticate, authorize("sales.read", "inventory.read", "purchases.read", "dashboard.full", "products.read", "customers.manage", "suppliers.manage", "payments.read","payments.customer","payments.supplier"),
    async (req, res) => {
        const can = permission => req.user.permissions.includes(permission);
        const full = can("dashboard.full");
        const result = { counts: {}, orders: [], reports:Object.keys(reports).filter(key=>full || can(reports[key][0])) };
        const counts = {products:"products.read", customers:"customers.manage", suppliers:"suppliers.manage", warehouses:"inventory.read"};
        for (const [name,permission] of Object.entries(counts)) {
            if (full || can(permission)) {
                const [row] = await rows("SELECT count(*)::int AS count FROM " + name);
                result.counts[name] = row.count;
            }
        }
        if (full || can("inventory.read")) {
            result.low = await rows(inventory + " WHERE p.is_active AND i.available<=p.minimum_stock ORDER BY i.available,p.name");
            result.counts.low = new Set(result.low.map(item => item.sku)).size;
            if (full || can("inventory.adjust")) {
                result.stock = await rows(`SELECT w.name,coalesce(sum(i.on_hand*p.purchase_price),0) AS value
                    FROM warehouses w LEFT JOIN inventory i ON w.id=i.warehouse_id
                    LEFT JOIN products p ON p.id=i.product_id GROUP BY w.id ORDER BY value DESC,w.name`);
                result.counts.value = result.stock.reduce((sum,row) => sum + Number(row.value),0);
            }
        }
        const types = ["sales","purchase"].filter(type => full || can(type + (type==="sales"?".read":"s.read")));
        if (types.length) {
            const source = types.map(orders).join(" UNION ALL ");
            result.orders = await rows(source + " ORDER BY date DESC, order_no DESC LIMIT 6");
            const eligible = "status NOT IN ('draft','pending_approval') AND (status <> 'cancelled' OR total>0)";
            result.months = await rows(`WITH orders AS (${source})
                SELECT to_char(m,'Mon YY') AS month,
                ${types.map(type => `coalesce(sum(total) FILTER(WHERE type='${type}'),0)::float AS ${type}`).join(",")}
                FROM generate_series(date_trunc('month',current_date)-interval '11 months',
                     date_trunc('month',current_date),interval '1 month') m
                LEFT JOIN orders ON date_trunc('month',date::date)=m AND ${eligible}
                GROUP BY m ORDER BY m`);
            const totals = await rows(`SELECT type,count(*)::int AS count,
                coalesce(sum(outstanding) FILTER(WHERE ${eligible}),0) AS due,
                count(*) FILTER(WHERE outstanding>0 AND ${eligible})::int AS pending
                FROM (${source}) orders GROUP BY type`);
            for (const type of types) {
                const total = totals.find(row => row.type===type);
                result.counts[type] = total?.count || 0;
                result.counts[type==="sales"?"receivable":"payable"] = total?.due || 0;
            }
            result.counts.pending = totals.reduce((sum,row) => sum+row.pending,0);
        }
        res.set("Cache-Control", "no-store").json(result);
    });

router.use("/notifications",require("./notifications"));
module.exports = router;
