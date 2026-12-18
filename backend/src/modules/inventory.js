const router = require("express").Router();
const pool = require("../config/db");
const authenticate = require("../middleware/authenticate");
const authorize = require("../middleware/authorize");

router.use(authenticate, authorize("inventory.read"), (req,res,next)=>{
    res.set("Cache-Control","no-store");
    next();
});

function check(ok,message,status=400) {
    if (!ok) throw Object.assign(new Error(message),{stockStatus:status});
}
function id(raw) {
    check(["number","string"].includes(typeof raw) && /^[1-9]\d{0,18}$/.test(raw)
        && BigInt(raw)<=9223372036854775807n,"Invalid record ID.");
    return String(raw);
}
function quantity(raw) {
    check(["number","string"].includes(typeof raw) && /^\d{1,13}(\.\d{1,3})?$/.test(raw) && Number(raw)>0,
        "Enter a positive quantity with up to three decimal places.");
    return String(raw);
}
function text(raw,max) {
    check(typeof raw==="string" && raw.trim() && !raw.includes("\0") && raw.trim().length<=max,
        "Provide a valid reference and reason.");
    return raw.trim();
}

router.get("/",async (req,res)=>{
    const {rows}=await pool.query(`
        SELECT i.id,i.warehouse_id,i.product_id,w.name AS warehouse,p.name AS product,p.sku,
               u.symbol AS unit,i.on_hand,i.reserved,i.available,p.minimum_stock,
               p.is_active AND i.available<=p.minimum_stock AS low,i.updated_at
        FROM inventory i JOIN products p ON p.id=i.product_id JOIN warehouses w ON w.id=i.warehouse_id
        JOIN units u ON u.id=p.unit_id ORDER BY p.name,w.name`);
    res.json(rows);
});

router.get("/options",async (req,res)=>{
    const {rows:warehouses}=await pool.query("SELECT id,name,is_active FROM warehouses ORDER BY name");
    const {rows:products}=await pool.query(`SELECT p.id,p.name,p.sku,u.symbol AS unit FROM products p
        JOIN units u ON u.id=p.unit_id WHERE p.is_active ORDER BY p.name`);
    res.json({warehouses,products});
});

router.get("/movements",async (req,res)=>{
    const {rows}=await pool.query(`
        SELECT m.id,m.created_at,i.warehouse_id,w.name AS warehouse,p.name AS product,p.sku,
               u.symbol AS unit,m.kind,m.on_hand_delta,m.reserved_delta,m.reason,
               coalesce(g.reference,s.reference,m.reference) AS reference,a.full_name AS actor
        FROM stock_movements m JOIN inventory i ON i.id=m.inventory_id
        JOIN products p ON p.id=i.product_id JOIN units u ON u.id=p.unit_id
        JOIN warehouses w ON w.id=i.warehouse_id LEFT JOIN users a ON m.actor_id=a.id
        LEFT JOIN goods_receipt_items gi ON m.kind='purchase' AND gi.id::text=m.reference
        LEFT JOIN goods_receipts g ON g.id=gi.document_id
        LEFT JOIN shipment_items si ON m.kind='ship' AND si.id::text=m.reference
        LEFT JOIN shipments s ON s.id=si.document_id ORDER BY m.created_at DESC,m.id DESC`);
    res.json(rows);
});

router.get("/transfers",authorize("transfers.manage","transfers.approve"),async (req,res)=>{
    const {rows}=await pool.query(`
        SELECT t.id,t.transfer_no,t.status,t.created_at,t.source_id,t.destination_id,
               src.name AS source,dst.name AS destination,c.full_name AS creator,
               a.full_name AS approver,d.full_name AS dispatcher,r.full_name AS receiver,
               (SELECT json_agg(json_build_object('name',p.name,'sku',p.sku,'quantity',l.qty::text,
                    'unit',u.symbol) ORDER BY l.id) FROM stock_transfer_items l
                    JOIN products p ON p.id=l.product_id JOIN units u ON u.id=p.unit_id
                    WHERE l.transfer_id=t.id) AS items
        FROM stock_transfers t JOIN warehouses src ON src.id=t.source_id
        JOIN warehouses dst ON dst.id=t.destination_id LEFT JOIN users c ON c.id=t.created_by
        LEFT JOIN users a ON a.id=t.approved_by LEFT JOIN users d ON d.id=t.dispatched_by
        LEFT JOIN users r ON r.id=t.received_by ORDER BY t.created_at DESC,t.id DESC`);
    res.json(rows);
});

function transaction(handler) {
    return async (req,res)=>{
        const db=await pool.connect();
        try {
            await db.query("BEGIN");
            const result=await handler(db,req);
            await db.query("COMMIT");
            res.status(req.method==="POST"?201:200).json(result);
        } catch(error) {
            await db.query("ROLLBACK");
            throw error;
        } finally { db.release(); }
    };
}

async function activeWarehouses(db,ids) {
    const rows=await db.query("SELECT id FROM warehouses WHERE id=ANY($1::bigint[]) AND is_active ORDER BY id FOR SHARE",[ids]);
    check(rows.rowCount===ids.length,"Choose distinct active warehouses.");
}
router.post("/adjustments",authorize("inventory.adjust"),transaction(async (db,req)=>{
    const body=req.body||{};
    const warehouse=id(body.warehouse_id), product=id(body.product_id);
    const qty=quantity(body.qty),reason=text(body.reason,500),reference=text(body.reference,100);
    check(["increase","decrease","damage","loss"].includes(body.kind),"Select an adjustment type.");
    const kind=["damage","loss"].includes(body.kind)?body.kind:"adjust";
    const delta=body.kind==="increase"?qty:"-"+qty;
    await activeWarehouses(db,[warehouse]);
    const {rows:[item]}=await db.query("SELECT name FROM products WHERE id=$1 AND is_active FOR SHARE",[product]);
    check(item,"Choose an active product.");
    await db.query("SELECT adjust_stock($1,$2,$3,$4,$5,$6,$7)",[warehouse,product,delta,kind,reference,req.user.id,reason]);
    const {rows:[stock]}=await db.query("SELECT * FROM inventory WHERE warehouse_id=$1 AND product_id=$2",[warehouse,product]);
    await db.query(`INSERT INTO activity_logs(user_id,action,entity_type,entity_id,details)
        VALUES($1,$2,'inventory',$3,$4)`,[req.user.id,"inventory."+body.kind,stock.id,{target:item.name,delta,reference}]);
    return stock;
}));

async function recordTransfer(db,user,transfer) {
    const {id,transfer_no,status}=transfer;
    await db.query(`INSERT INTO activity_logs(user_id,action,entity_type,entity_id,details)
        VALUES($1,$2,'stock_transfers',$3,$4)`,[user.id,"transfer."+status,id,{target:transfer_no}]);
    await db.query(`INSERT INTO notifications(user_id,kind,message,entity_id)
        SELECT DISTINCT u.id,'transfer',$1::text,$2::bigint FROM users u JOIN user_roles ur ON ur.user_id=u.id
        JOIN role_permissions rp ON rp.role_id=ur.role_id JOIN permissions p ON p.id=rp.permission_id
        WHERE u.is_active AND p.code IN ('transfers.manage','transfers.approve') AND u.id<>$3`,
        ["Transfer "+transfer_no+" is "+status.replaceAll("_"," ")+".",id,user.id]);
    return transfer;
}

router.post("/transfers",authorize("transfers.manage"),transaction(async (db,req)=>{
    const body=req.body||{};
    const source=id(body.source_id), destination=id(body.destination_id);
    const reference=text(body.transfer_no,100);
    await activeWarehouses(db,[source,destination]);
    check(Array.isArray(body.items)&&body.items.length,"Add a product.");
    const items=body.items.map(row=>({product:id(row?.product_id),qty:quantity(row?.qty)}));
    check(new Set(items.map(i=>i.product)).size===items.length,"Include each product once.");
    const {rows:[transfer]}=await db.query(`INSERT INTO stock_transfers(transfer_no,source_id,destination_id,created_by)
        VALUES($1,$2,$3,$4) RETURNING *`,[reference,source,destination,req.user.id]);
    for (const item of items) {
        const line=await db.query(`INSERT INTO stock_transfer_items(transfer_id,product_id,qty)
            SELECT $1,p.id,$2::numeric FROM products p JOIN inventory i ON i.product_id=p.id
            WHERE i.warehouse_id=$3 AND p.id=$4 AND p.is_active AND i.available >= $2::numeric`,
            [transfer.id,item.qty,source,item.product]);
        check(line.rowCount,"Not enough available stock at the source.",409);
    }
    return recordTransfer(db,req.user,transfer);
}));

router.put("/transfers/:id/status",authorize("transfers.manage","transfers.approve"),transaction(async (db,req)=>{
    const status=req.body?.status;
    const {rows:[current]}=await db.query("SELECT * FROM stock_transfers WHERE id=$1 FOR UPDATE",[id(req.params.id)]);
    check(current,"Transfer not found.",404);
    const required=status==="approved"?"transfers.approve":"transfers.manage";
    check(req.user.permissions.includes(required) || status==="cancelled" && req.user.permissions.includes("transfers.approve"),
        "You cannot perform this transfer action.",403);
    const transitions={pending:["approved","cancelled"],approved:["in_transit","cancelled"],in_transit:["received"]};
    check(transitions[current.status]?.includes(status),"This transfer cannot move to that status.",409);
    if (status==="in_transit") await activeWarehouses(db,[current.source_id,current.destination_id]);
    // The existing trigger posts both legs at their respective transitions.
    const {rows:[transfer]}=await db.query(`UPDATE stock_transfers SET status=$1,
        approved_by=CASE WHEN $1='approved' THEN $2 ELSE approved_by END,
        dispatched_by=CASE WHEN $1='in_transit' THEN $2 ELSE dispatched_by END,
        received_by=CASE WHEN $1='received' THEN $2 ELSE received_by END
        WHERE id=$3 RETURNING *`,[status,req.user.id,current.id]);
    return recordTransfer(db,req.user,transfer);
}));

router.use((error,req,res,next)=>{
    if (error.stockStatus) return res.status(error.stockStatus).json({message:error.message});
    if (error.code==="23505") return res.status(409).json({message:"This reference has already been used."});
    if (error.code==="23514") return res.status(409).json({message:"Not enough available stock. Reserved units cannot be removed."});
    if (error.code==="22003") return res.status(400).json({message:"Resulting stock exceeds the supported quantity."});
    next(error);
});
module.exports=router;
