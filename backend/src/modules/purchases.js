const router = require("express").Router();
const pool = require("../config/db");
const authenticate = require("../middleware/authenticate");
const authorize = require("../middleware/authorize");

const {check,id,text,date,decimal,lines,write,log,notify} = require("./orderHelpers");

for (const path of ["/purchases","/warehouses"]) {
    router.use(path,authenticate,(req,res,next)=>{
        res.set("Cache-Control","no-store");
        next();
    });
}

router.get("/warehouses",authorize("inventory.read","warehouses.manage"),async (req,res)=>{
    const result=await pool.query("SELECT id,name,address,is_active FROM warehouses ORDER BY lower(name)");
    res.json(result.rows);
});
const warehouseWrite=write(async (db,req)=>{
    const fields=[text(req.body?.name,150),text(req.body?.address,1000,true)];
    const create=req.method==="POST";
    const {rows:[row]}=create
        ? await db.query("INSERT INTO warehouses(name,address) VALUES($1,$2) RETURNING *",fields)
        : await db.query("UPDATE warehouses SET name=$1,address=$2 WHERE id=$3 RETURNING *",[...fields,id(req.params.id)]);
    check(row,"Warehouse not found.",404);
    await log(db,req.user,create?"warehouse.created":"warehouse.updated","warehouses",row);
    return row;
});
router.post("/warehouses",authorize("warehouses.manage"),warehouseWrite);
router.put("/warehouses/:id",authorize("warehouses.manage"),warehouseWrite);

router.use("/purchases",authorize("purchases.read"));
const summary=`SELECT o.id,o.order_no,o.order_date::text AS date,o.expected_delivery::text,
    o.supplier_id,o.warehouse_id,s.name AS supplier,w.name AS warehouse,o.status,b.total,b.outstanding
    FROM purchase_orders o JOIN suppliers s ON s.id=o.supplier_id
    JOIN warehouses w ON w.id=o.warehouse_id JOIN purchase_balances b ON b.id=o.id`;
router.get("/purchases",async (req,res)=>{
    const {rows}=await pool.query(summary+" ORDER BY o.order_date DESC,o.id DESC");
    res.json(rows);
});
router.get("/purchases/options",authorize("purchases.create"),async (req,res)=>{
    const {rows:[options]}=await pool.query(`SELECT current_date::text AS today,
        ARRAY(SELECT json_build_object('id',id::text,'name',name) FROM suppliers WHERE is_active ORDER BY name) suppliers,
        ARRAY(SELECT json_build_object('id',id::text,'name',name) FROM warehouses WHERE is_active ORDER BY name) warehouses,
        ARRAY(SELECT json_build_object('id',p.id::text,'name',p.name,'sku',p.sku,'price',p.purchase_price::text,'unit',u.symbol)
          FROM products p JOIN units u ON u.id=p.unit_id WHERE p.is_active ORDER BY p.name) products`);
    res.json(options);
});
router.get("/purchases/:id",async (req,res)=>{
    const params=[id(req.params.id)];
    const {rows:[order]}=await pool.query(summary+" WHERE o.id=$1",params);
    check(order,"Purchase order not found.",404);
    const {rows:items}=await pool.query(`SELECT i.*,p.sku,p.name,u.symbol,round(i.qty*i.unit_price,2) AS subtotal,
        coalesce(sum(r.qty),0) AS received, i.qty-coalesce(sum(r.qty),0) AS remaining
        FROM purchase_order_items i JOIN products p ON p.id=i.product_id JOIN units u ON u.id=p.unit_id
        LEFT JOIN goods_receipt_items r ON r.order_item_id=i.id WHERE i.order_id=$1
        GROUP BY i.id,p.id,u.id ORDER BY i.id`,params);
    const {rows:receipts}=await pool.query(`SELECT reference,received_at FROM goods_receipts WHERE order_id=$1 ORDER BY id`,params);
    res.json({...order,items,receipts});
});

async function lockOrder(db,value) {
    const {rows:[order]}=await db.query("SELECT * FROM purchase_orders WHERE id=$1 FOR UPDATE",[id(value)]);
    check(order,"Purchase order not found.",404);
    return order;
}
async function checkActive(db,supplier,warehouse,products) {
    const ok=await db.query(`SELECT s.id FROM suppliers s CROSS JOIN warehouses w
        WHERE s.id=$1 AND w.id=$2 AND s.is_active AND w.is_active FOR SHARE`,[supplier,warehouse]);
    check(ok.rowCount,"Choose an active supplier and warehouse.");
    const active=await db.query("SELECT id FROM products WHERE id=ANY($1::bigint[]) AND is_active ORDER BY id FOR SHARE",[products]);
    check(active.rowCount===products.length,"Choose active products.");
}
const saveDraft=write(async (db,req)=>{
    const body=req.body||{};
    const products=lines(body.items,"product_id");
    const params=[id(body.supplier_id),id(body.warehouse_id),date(body.order_date),body.expected_delivery?date(body.expected_delivery):null];
    check(!params[3] || params[3]>=params[2],"Delivery cannot precede the order date.");
    const create=req.method==="POST";
    if (!create) {
        const current=await lockOrder(db,req.params.id);
        check(current.status==="draft","Only drafts can be edited.",409);
    }
    await checkActive(db,params[0],params[1],products);
    const {rows:[order]}=create
        ? await db.query(`INSERT INTO purchase_orders(supplier_id,warehouse_id,order_date,expected_delivery,created_by,request_id)
            VALUES($1,$2,$3,$4,$5,$6) RETURNING id,order_no,status`,[...params,req.user.id,body.request_id??null])
        : await db.query(`UPDATE purchase_orders SET supplier_id=$1,warehouse_id=$2,order_date=$3,expected_delivery=$4
            WHERE id=$5 RETURNING id,order_no,status`,[...params,req.params.id]);
    if (!create) await db.query("DELETE FROM purchase_order_items WHERE order_id=$1",[order.id]);
    for (const item of body.items) {
        await db.query(`INSERT INTO purchase_order_items(order_id,product_id,qty,unit_price,discount,tax)
            VALUES($1,$2,$3,$4,$5,$6)`,[order.id,item.product_id,decimal(item.qty,true),decimal(item.unit_price),
            decimal(item.discount??0),decimal(item.tax??0)]);
    }
    await log(db,req.user,create?"purchase.created":"purchase.edited","purchase_orders",order);
    return order;
});
router.post("/purchases",authorize("purchases.create"),saveDraft);
router.put("/purchases/:id",authorize("purchases.create"),saveDraft);

router.put("/purchases/:id/status",authorize("purchases.create","purchases.approve"),write(async (db,req)=>{
    const order=await lockOrder(db,req.params.id);
    const next=req.body?.status;
    const valid=next==="pending_approval" && order.status==="draft" ||
        next==="approved" && order.status==="pending_approval" ||
        next==="cancelled" && ["draft","pending_approval","approved","partially_received"].includes(order.status);
    check(valid,"Invalid purchase status change.",409);
    const approval=next==="approved" || (next==="cancelled" && ["approved","partially_received"].includes(order.status));
    check(req.user.permissions.includes(approval?"purchases.approve":"purchases.create"),"Permission denied.",403);
    if (next!=="cancelled") {
        const {rows}=await db.query("SELECT product_id FROM purchase_order_items WHERE order_id=$1",[order.id]);
        await checkActive(db,order.supplier_id,order.warehouse_id,rows.map(row=>row.product_id));
    }
    await db.query(`UPDATE purchase_orders SET status=$1,
        approved_by=CASE WHEN $1='approved' THEN $2 ELSE approved_by END WHERE id=$3`,[next,req.user.id,order.id]);
    await log(db,req.user,"purchase."+next,"purchase_orders",order);
    if (next==="pending_approval") await notify(db,order,"purchase","needs approval.","purchases.approve");
    if (next==="approved") await notify(db,order,"purchase","was approved.","purchases.receive");
    return {id:order.id,status:next};
}));

router.post("/purchases/:id/receipts",authorize("purchases.receive"),write(async (db,req)=>{
    const order=await lockOrder(db,req.params.id);
    check(["approved","partially_received"].includes(order.status),"This order is not open for receiving.",409);
    const items=req.body?.items;
    lines(items,"order_item_id");
    const reference=text(req.body.reference,100);
    const {rows:[receipt]}=await db.query(`INSERT INTO goods_receipts(order_id,reference,actor_id)
        VALUES($1,$2,$3) RETURNING id,reference`,[order.id,reference,req.user.id]);
    const {rows}=await db.query(`SELECT i.id FROM purchase_order_items i WHERE i.order_id=$1
        ORDER BY i.product_id`,[order.id]);
    const byId=new Map(items.map(item=>[String(item.order_item_id),item]));
    check(rows.filter(row=>byId.has(row.id)).length===items.length,"Select lines from this order.");
    for (const row of rows) {
        const item=byId.get(row.id);
        if (!item) continue;
        // The receipt trigger checks cumulative quantities, posts stock and sets the status.
        await db.query(`INSERT INTO goods_receipt_items(order_id,document_id,order_item_id,qty)
            VALUES($1,$2,$3,$4)`,[order.id,receipt.id,row.id,decimal(item.qty,true)]);
    }
    await log(db,req.user,"purchase.receipt","goods_receipts",{id:receipt.id,name:reference});
    await notify(db,order,"receipt","received goods under "+reference+".","inventory.adjust");
    const updated=await lockOrder(db,order.id);
    return {...receipt,status:updated.status};
}));

router.use((error,req,res,next)=>{
    if (error.orderStatus) return res.status(error.orderStatus).json({message:error.message});
    if (error.code==="23505") return res.status(409).json({message:"That warehouse name, order request or receipt reference already exists."});
    if (error.code==="P0001") return res.status(409).json({message:error.message});
    if (["22007","22008","22P02","22003","23514"].includes(error.code))
        return res.status(400).json({message:"Check dates, quantities, prices and discounts. Discounts cannot exceed the line subtotal."});
    next(error);
});
module.exports=router;
