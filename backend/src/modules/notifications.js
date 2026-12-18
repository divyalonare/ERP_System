const router=require("express").Router();
const pool=require("../config/db");
const authenticate=require("../middleware/authenticate");

function scope(user) {
    const sides=["customer","supplier"].filter(side=>
        user.permissions.includes("payments.read") || user.permissions.includes("payments."+side));
    return [user.id,sides];
}

// Include the date in reminder IDs so yesterday's open tab cannot dismiss today's alert.
const reminders=`WITH reminders AS (
    SELECT concat(p.side,'-',p.order_id,'-',current_date::text) AS id,
        p.side,p.order_id,p.order_no,p.outstanding,r.read_at
    FROM pending_payments p LEFT JOIN payment_reminder_reads r
        ON r.user_id=$1 AND r.side=p.side AND r.order_id=p.order_id AND r.read_at>=current_date
    WHERE p.side=ANY($2::text[])
)`;

router.use(authenticate,(req,res,next)=>{
    res.set("Cache-Control","no-store");
    next();
});

router.get("/",async(req,res)=>{
    const {rows}=await pool.query(reminders+`
        SELECT id::text,kind,message,read_at,created_at FROM notifications WHERE user_id=$1
        UNION ALL
        SELECT id,'pending_payment',order_no || ' - ' ||
            CASE side WHEN 'customer' THEN 'collect INR ' ELSE 'pay supplier INR ' END ||
            outstanding::numeric(18,2)::text,read_at,current_date::timestamptz FROM reminders
        ORDER BY read_at NULLS FIRST,created_at DESC,id DESC`,scope(req.user));
    res.json(rows);
});

router.get("/unread",async(req,res)=>{
    const {rows}=await pool.query(reminders+`
        SELECT ((SELECT count(*) FROM notifications WHERE user_id=$1 AND read_at IS NULL)
              + (SELECT count(*) FROM reminders WHERE read_at IS NULL))::int AS count`,scope(req.user));
    res.json(rows[0]);
});

async function markRead(req,res) {
    const id=req.params.id ?? null;
    const {rows}=await pool.query(reminders+`,
        alerts AS (
            UPDATE notifications SET read_at=coalesce(read_at,now())
            WHERE user_id=$1 AND (($3::text IS NULL AND read_at IS NULL) OR id::text=$3)
            RETURNING id
        ), acknowledgements AS (
            INSERT INTO payment_reminder_reads(user_id,side,order_id)
            SELECT $1,side,order_id FROM reminders WHERE $3::text IS NULL OR id=$3
            ON CONFLICT(user_id,side,order_id) DO UPDATE SET read_at=excluded.read_at
            RETURNING order_id
        )
        SELECT EXISTS(SELECT FROM alerts) OR EXISTS(SELECT FROM acknowledgements) AS found`,
        [...scope(req.user),id]);
    if(id && !rows[0].found) return res.status(404).json({message:"Notification no longer available."});
    res.sendStatus(204);
}
router.patch("/read",markRead);
router.patch("/:id/read",markRead);
module.exports=router;
