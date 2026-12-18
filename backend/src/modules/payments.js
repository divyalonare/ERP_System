const router=require("express").Router();
const pool=require("../config/db");
const authenticate=require("../middleware/authenticate");
const authorize=require("../middleware/authorize");
const {check,id,text,decimal,write,log}=require("./orderHelpers");

router.use(authenticate,authorize("payments.read","payments.customer","payments.supplier"),(req,res,next)=>{
    res.set("Cache-Control","no-store");
    next();
});

const history=`SELECT p.id,p.reference,p.paid_at::date::text AS date,r.party,
    CASE WHEN s.id IS NULL THEN 'supplier' ELSE 'customer' END AS type,
    coalesce(s.order_no,b.order_no) AS order_no,p.method,p.amount
    FROM payments p JOIN payment_receipts r ON r.payment_id=p.id
    LEFT JOIN sales_orders s ON s.id=p.sales_order_id
    LEFT JOIN purchase_orders b ON b.id=p.purchase_order_id`;

function scope(user){
    return ["customer","supplier"].map(type=>user.permissions.includes("payments.read") ||
        user.permissions.includes("payments."+type));
}

router.get("/",async(req,res)=>{
    const result=await pool.query(history+` WHERE ($1 AND s.id IS NOT NULL) OR ($2 AND b.id IS NOT NULL)
        ORDER BY p.paid_at DESC,p.id DESC`,scope(req.user));
    res.json(result.rows);
});

// Only the two fixed calls below supply SQL identifiers.
function orders(kind,party,allowed){
    return `SELECT o.id,o.order_no,o.order_date::text AS date,'${party}' AS type,c.name AS party,
        b.total,b.paid,b.refunded,b.credit,b.outstanding,b.payment_status
        FROM ${kind}_orders o JOIN ${kind}_balances b USING(id)
        JOIN ${party}s c ON c.id=o.${party}_id
        WHERE ${allowed} AND o.status NOT IN ('draft','pending_approval')
        AND (o.status<>'cancelled' OR b.total>0 OR b.paid>0)`;
}
router.get("/orders",async(req,res)=>{
    const result=await pool.query(orders("sales","customer","$1")+" UNION ALL "+
        orders("purchase","supplier","$2")+" ORDER BY date DESC,order_no",scope(req.user));
    res.json(result.rows);
});

router.post("/",write(async(db,req)=>{
    const {type,order_id,method,amount,reference}=req.body||{};
    check(["customer","supplier"].includes(type),"Choose a customer or supplier payment.");
    check(req.user.permissions.includes("payments."+type),"Payment permission required.",403);
    check(["cash","bank_transfer","upi","cheque"].includes(method),"Invalid payment method.");
    const value=decimal(amount);
    check(Number(value)>0,"Enter a positive payment amount.");
    const order=id(order_id);
    const ref=text(reference,80);
    // check_payment locks the order and verifies the live balance before insertion.
    const {rows:[payment]}=await db.query(`INSERT INTO payments
        (reference,sales_order_id,purchase_order_id,amount,method,actor_id)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [ref,type==="customer"?order:null,type==="supplier"?order:null,value,method,req.user.id]);
    await log(db,req.user,"payments."+type,"payments",{...payment,name:ref});
    return (await db.query(history+" WHERE p.id=$1",[payment.id])).rows[0];
}));

router.use((error,req,res,next)=>{
    if(error.orderStatus) return res.status(error.orderStatus).json({message:error.message});
    if(error.code==="23505") return res.status(409).json({message:"Reference already used. Check payment history."});
    if(error.code==="P0001") return res.status(409).json({message:"Order unavailable or amount exceeds the current balance. Refresh the order."});
    if(["P0002","23503"].includes(error.code)) return res.status(404).json({message:"Order not found."});
    next(error);
});
module.exports=router;
