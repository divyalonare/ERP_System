const router = require("express").Router();
const pool = require("../config/db");
const authenticate = require("../middleware/authenticate");
const authorize = require("../middleware/authorize");
const {check,id,text,date,decimal,lines,write,log,notify} = require("./orderHelpers");

router.use(authenticate,authorize("sales.read"),(req,res,next)=>{
    res.set("Cache-Control","no-store");
    next();
});

const summary=`SELECT o.id,o.order_no,o.invoice_no,o.order_date::text AS date,o.status,
    o.customer_id,o.warehouse_id,c.name AS customer,w.name AS warehouse,
    b.total,b.outstanding,b.payment_status
    FROM sales_orders o JOIN customers c ON c.id=o.customer_id
    JOIN warehouses w ON w.id=o.warehouse_id JOIN sales_balances b ON b.id=o.id`;

router.get("/",async (req,res)=>{
    res.json((await pool.query(summary+" ORDER BY o.order_date DESC,o.id DESC")).rows);
});

router.get("/options",authorize("sales.create"),async (req,res)=>{
    const {rows:[data]}=await pool.query(`SELECT current_date::text AS today,
        ARRAY(SELECT json_build_object('id',id::text,'name',name) FROM customers WHERE is_active ORDER BY name) customers,
        ARRAY(SELECT json_build_object('id',id::text,'name',name) FROM warehouses WHERE is_active ORDER BY name) warehouses,
        ARRAY(SELECT json_build_object('id',p.id::text,'name',p.name,'sku',p.sku,'price',p.selling_price::text,'unit',u.symbol)
            FROM products p JOIN units u ON u.id=p.unit_id WHERE p.is_active ORDER BY p.name) products`);
    res.json(data);
});

router.get("/availability/:warehouse",authorize("sales.create"),async (req,res)=>{
    const {rows}=await pool.query("SELECT product_id,available FROM inventory WHERE warehouse_id=$1",[id(req.params.warehouse)]);
    res.json(Object.fromEntries(rows.map(row=>[row.product_id,row.available])));
});

router.get("/:id",async (req,res)=>{
    const params=[id(req.params.id)];
    const {rows:[order]}=await pool.query(summary+" WHERE o.id=$1",params);
    check(order,"Sales order not found.",404);
    const {rows:items}=await pool.query(`SELECT i.*,p.sku,p.name,u.symbol,
        coalesce(sum(s.qty),0) AS shipped,i.qty-coalesce(sum(s.qty),0) AS remaining,
        coalesce(v.available,0) AS available
        FROM sales_order_items i JOIN products p ON p.id=i.product_id JOIN units u ON u.id=p.unit_id
        LEFT JOIN inventory v ON v.product_id=p.id AND v.warehouse_id=$2
        LEFT JOIN shipment_items s ON s.order_item_id=i.id
        WHERE i.order_id=$1 GROUP BY i.id,p.id,u.id,v.id ORDER BY i.id`,[order.id,order.warehouse_id]);
    const {rows:shipments}=await pool.query("SELECT reference,shipped_at FROM shipments WHERE order_id=$1 ORDER BY id",params);
    res.json({...order,items,shipments});
});

async function lockOrder(db,value) {
    const {rows:[order]}=await db.query("SELECT * FROM sales_orders WHERE id=$1 FOR UPDATE",[id(value)]);
    check(order,"Sales order not found.",404);
    return order;
}
async function checkActive(db,customer,warehouse,products) {
    const ok=await db.query(`SELECT s.id FROM customers s CROSS JOIN warehouses w
        WHERE s.id=$1 AND w.id=$2 AND s.is_active AND w.is_active FOR SHARE`,[customer,warehouse]);
    check(ok.rowCount,"Choose an active customer and warehouse.");
    const active=await db.query("SELECT id FROM products WHERE id=ANY($1::bigint[]) AND is_active ORDER BY id FOR SHARE",[products]);
    check(active.rowCount===products.length,"Choose active products.");
}
const saveDraft=write(async (db,req)=>{
    const body=req.body||{};
    const products=lines(body.items,"product_id");
    const params=[id(body.customer_id),id(body.warehouse_id),date(body.order_date)];
    const create=req.method==="POST";
    if (!create) {
        const current=await lockOrder(db,req.params.id);
        check(current.status==="draft","Only drafts can be edited.",409);
    }
    await checkActive(db,params[0],params[1],products);
    const {rows:[order]}=create
        ? await db.query(`INSERT INTO sales_orders(customer_id,warehouse_id,order_date,created_by,request_id)
            VALUES($1,$2,$3,$4,$5) RETURNING id,order_no,status`,[...params,req.user.id,body.request_id??null])
        : await db.query(`UPDATE sales_orders SET customer_id=$1,warehouse_id=$2,order_date=$3
            WHERE id=$4 RETURNING id,order_no,status`,[...params,req.params.id]);
    if (!create) await db.query("DELETE FROM sales_order_items WHERE order_id=$1",[order.id]);
    for (const item of body.items) {
        await db.query(`INSERT INTO sales_order_items(order_id,product_id,qty,unit_price,discount,tax)
            VALUES($1,$2,$3,$4,$5,$6)`,[order.id,item.product_id,decimal(item.qty,true),decimal(item.unit_price),
            decimal(item.discount??0),decimal(item.tax??0)]);
    }
    await log(db,req.user,create?"sales.created":"sales.edited","sales_orders",order);
    return order;
});
router.post("/",authorize("sales.create"),saveDraft);
router.put("/:id",authorize("sales.create"),saveDraft);


router.put("/:id/status",write(async (db,req)=>{
    const next=req.body?.status;
    const permissions={confirmed:"sales.create",processing:"sales.ship",cancelled:"sales.create",delivered:"sales.ship"};
    check(Object.hasOwn(permissions,next) && typeof next==="string","Unknown status. Use shipments to ship stock.");
    check(req.user.permissions.includes(permissions[next]),"Permission denied.",403);
    const order=await lockOrder(db,req.params.id);
    const transitions={draft:["confirmed","cancelled"],confirmed:["processing","cancelled"],
        processing:["cancelled"],partially_shipped:["cancelled"],shipped:["delivered"]};
    check(transitions[order.status]?.includes(next),"This order cannot move to that status.",409);
    if (next==="confirmed") {
        const {rows}=await db.query("SELECT product_id,qty FROM sales_order_items WHERE order_id=$1 ORDER BY product_id",[order.id]);
        await checkActive(db,order.customer_id,order.warehouse_id,rows.map(r=>r.product_id));
        // Lock in product order so competing confirmations see the latest available balance.
        for (const row of rows) {
            const stock=await db.query(`SELECT id FROM inventory WHERE warehouse_id=$1
                AND product_id=$2 AND available >= $3::numeric FOR UPDATE`,[order.warehouse_id,row.product_id,row.qty]);
            check(stock.rowCount,"Insufficient available stock. Review quantities or select another warehouse.",409);
        }
    }
    await db.query(`UPDATE sales_orders SET status=$1,
        confirmed_by=CASE WHEN $1='confirmed' THEN $2 ELSE confirmed_by END,
        cancelled_by=CASE WHEN $1='cancelled' THEN $2 ELSE cancelled_by END WHERE id=$3`,[next,req.user.id,order.id]);
    await log(db,req.user,"sales."+next,"sales_orders",order);
    await notify(db,order,"sales","is "+next+".","sales.read");
    return {id:order.id,status:next};
}));

router.post("/:id/shipments",authorize("sales.ship"),write(async (db,req)=>{
    const order=await lockOrder(db,req.params.id);
    check(["confirmed","processing","partially_shipped"].includes(order.status),"This order is not open for shipment.",409);
    const items=req.body?.items;
    lines(items,"order_item_id");
    const reference=text(req.body.reference,100);
    const {rows:[shipment]}=await db.query(`INSERT INTO shipments(order_id,reference,actor_id)
        VALUES($1,$2,$3) RETURNING id,reference`,[order.id,reference,req.user.id]);
    const {rows}=await db.query(`SELECT i.id FROM sales_order_items i WHERE i.order_id=$1
        ORDER BY i.product_id`,[order.id]);
    const byId=new Map(items.map(item=>[String(item.order_item_id),item]));
    check(rows.filter(row=>byId.has(row.id)).length===items.length,"Select lines from this order.");
    for (const row of rows) {
        const item=byId.get(row.id);
        if (!item) continue;
        // The shipment trigger checks cumulative quantities, posts stock and sets the status.
        await db.query(`INSERT INTO shipment_items(order_id,document_id,order_item_id,qty)
            VALUES($1,$2,$3,$4)`,[order.id,shipment.id,row.id,decimal(item.qty,true)]);
    }
    await log(db,req.user,"sales.shipment","shipments",{id:shipment.id,name:reference});
    const updated=await lockOrder(db,order.id);
    await notify(db,updated,"sales","is "+updated.status.replaceAll("_"," ")+".","sales.read");
    return {...shipment,status:updated.status};
}));


// Freeze customer and line data on first issue, including only fulfilled quantities.
router.post("/:id/invoice",authorize("invoices.create"),write(async (db,req)=>{
    const order=await lockOrder(db,req.params.id);
    if (order.invoice_snapshot) return order.invoice_snapshot;
    check(["shipped","delivered","cancelled"].includes(order.status),"Finish shipping before invoicing.",409);
    const {rows:items}=await db.query(`SELECT p.name,p.sku,u.symbol,sum(s.qty)::text AS qty,i.unit_price,
        round(i.discount*sum(s.qty)/i.qty,2) AS discount,round(i.tax*sum(s.qty)/i.qty,2) AS tax,
        round(i.line_total*sum(s.qty)/i.qty,2) AS line_total
        FROM sales_order_items i JOIN shipment_items s ON s.order_item_id=i.id
        JOIN products p ON p.id=i.product_id JOIN units u ON u.id=p.unit_id
        WHERE i.order_id=$1 GROUP BY i.id,p.id,u.id ORDER BY i.id`,[order.id]);
    check(items.length,"No goods were shipped.",409);
    const {rows:[snapshot]}=await db.query(`SELECT o.order_no,coalesce(o.invoice_no,'INV-'||nextval('invoice_numbers')) AS invoice_no,
        current_date::text AS issued,c.name AS customer,c.address,c.email,c.phone,b.total
        FROM sales_orders o JOIN customers c ON c.id=o.customer_id JOIN sales_balances b ON b.id=o.id WHERE o.id=$1`,[order.id]);
    snapshot.items=items;
    await db.query("UPDATE sales_orders SET invoice_no=$1,invoice_snapshot=$2 WHERE id=$3",[snapshot.invoice_no,snapshot,order.id]);
    await log(db,req.user,"sales.invoice","sales_orders",order);
    return snapshot;
}));

router.use((error,req,res,next)=>{
    if (error.orderStatus) return res.status(error.orderStatus).json({message:error.message});
    if (error.code==="23505") return res.status(409).json({message:"Duplicate order request or shipment reference."});
    if (error.code==="P0001") return res.status(409).json({message:error.message});
    if (["22007","22008","22P02","22003","23514"].includes(error.code))
        return res.status(400).json({message:"Check dates, prices and quantities. Discounts cannot exceed the line subtotal."});
    next(error);
});
module.exports=router;
