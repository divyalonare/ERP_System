const router=require("express").Router();
const pool=require("../config/db");
const authenticate=require("../middleware/authenticate");
const authorize=require("../middleware/authorize");
const {check,id,text,decimal,write,log}=require("./orderHelpers");

const types=["sales","purchases"];
const access=[authenticate,authorize("sales.read","purchases.read","sales.returns","purchases.returns"),(req,res,next)=>{
    res.set("Cache-Control","no-store");
    next();
}];

// All interpolated identifiers come from the fixed order types.
function queries(type){
    const sales=type==="sales";
    const kind=sales?"sales":"purchase";
    const party=sales?"customer":"supplier";
    const fulfillment=sales?"shipment_items":"goods_receipt_items";
    const joins=` JOIN ${party}s c ON c.id=o.${party}_id
        JOIN warehouses w ON w.id=o.warehouse_id JOIN products p ON p.id=i.product_id`;
    const fields=`'${type}' AS type,o.order_no,c.name AS party,w.name AS warehouse,p.name AS product,p.sku`;
    return {
        kind,
        history:`SELECT ${fields},h.reference,h.reason,h.created_at::date::text AS date,
            i.qty,i.amount,i.settlement,CASE WHEN h.sales_order_id IS NULL THEN 'Sent back'
            WHEN i.resalable THEN 'Restocked' ELSE 'Not restocked' END AS stock
            FROM returns h JOIN return_items i ON i.return_id=h.id
            JOIN ${kind}_orders o ON o.id=h.${kind}_order_id ${joins}`,
        eligible:`SELECT ${fields},o.id AS order_id,i.product_id,i.line_total,i.qty,
            f.fulfilled-r.returned AS remaining,r.returned,r.value_returned,
            b.paid-b.refunded AS refundable
            FROM ${kind}_orders o JOIN ${kind}_order_items i ON i.order_id=o.id ${joins}
            JOIN ${kind}_balances b ON b.id=o.id
            CROSS JOIN LATERAL (SELECT sum(qty) AS fulfilled FROM ${fulfillment} WHERE order_item_id=i.id) f
            CROSS JOIN LATERAL (SELECT coalesce(sum(x.qty),0) AS returned,coalesce(sum(x.amount),0) AS value_returned
                FROM returns h JOIN return_items x ON x.return_id=h.id
                WHERE h.${kind}_order_id=o.id AND x.product_id=i.product_id) r
            WHERE f.fulfilled>r.returned`
    };
}

router.get("/returns",...access,async(req,res)=>{
    const can=p=>req.user.permissions.includes(p);
    const visible=types.filter(t=>can(t+".read") || can(t+".returns"));
    const editable=types.filter(t=>can(t+".returns"));
    const history=await pool.query(visible.map(t=>queries(t).history).join(" UNION ALL ")+" ORDER BY date DESC,reference DESC");
    const eligible=editable.length ? await pool.query(editable.map(t=>queries(t).eligible).join(" UNION ALL ")+" ORDER BY order_no,sku") : {rows:[]};
    res.json({history:history.rows,eligible:eligible.rows});
});

router.post(["/returns","/sales/:id/returns"],...access,write(async(db,req)=>{
    if(req.params.id) req.body={...req.body,type:"sales",order_id:req.params.id};
    const {type,order_id,product_id,qty,reason,reference,resalable,settlement}=req.body||{};
    check(types.includes(type),"Select an order type.");
    check(req.user.permissions.includes(type+".returns"),"Return permission required.",403);
    check(["credit","refund"].includes(settlement),"Select a credit or refund.");
    check(type==="sales" ? typeof resalable==="boolean" : !resalable,"Check the product condition.");
    const order=id(order_id), product=id(product_id), quantity=decimal(qty,true);
    const ref=text(reference,80), note=text(reason,300);
    const {kind,eligible}=queries(type);
    await db.query(`SELECT id FROM ${kind}_orders WHERE id=$1 FOR UPDATE`,[order]);
    // Cumulative rounding ensures the last return settles the exact original line value.
    const {rows:[line]}=await db.query(`SELECT refundable,
        round(line_total/qty*(returned+$3::numeric),2)-value_returned AS amount
        FROM (${eligible}) e WHERE order_id=$1 AND product_id=$2 AND remaining>=$3`,[order,product,quantity]);
    check(line,"Quantity exceeds the remaining shipped or received quantity.",409);
    const {rows:[header]}=await db.query(`INSERT INTO returns(reference,${kind}_order_id,reason,actor_id)
        VALUES($1,$2,$3,$4) RETURNING id`,[ref,order,note,req.user.id]);
    await db.query(`INSERT INTO return_items(return_id,product_id,qty,resalable,settlement,amount)
        VALUES($1,$2,$3,$4,$5,$6)`,[header.id,product,quantity,resalable===true,settlement,line.amount]);
    await log(db,req.user,type+".returned","returns",{...header,name:ref});
    return {id:header.id,reference:ref,amount:line.amount,settlement};
}));

router.use((error,req,res,next)=>{
    if(error.orderStatus) return res.status(error.orderStatus).json({message:error.message});
    if(error.code==="23505") return res.status(409).json({message:"Return reference already used."});
    if(error.code==="P0001") return res.status(409).json({message:"Check the return quantity and amount paid. Refunds cannot exceed unrefunded payments."});
    if(error.code==="23514") return res.status(409).json({message:"Check available stock and return value."});
    next(error);
});
module.exports=router;
