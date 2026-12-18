const router = require("express").Router();
const pool = require("../config/db");
const authenticate = require("../middleware/authenticate");
const authorize = require("../middleware/authorize");

function requireValid(ok, message) {
    if (!ok) throw Object.assign(new Error(message), { invalidContact: true });
}

function contactValues(body, supplier) {
    function field(key, max) {
        const value = body?.[key] ?? "";
        requireValid(typeof value === "string" && !value.includes("\0") && value.trim().length <= max,
            "Invalid " + key.replaceAll("_", " ") + ". Maximum length is " + max + ".");
        return value.trim() || null;
    }
    const name = field("name",150);
    const email = field("email",255);
    const phone = field("phone",30);
    requireValid(name,"Enter a name.");
    requireValid(!email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),"Enter a valid email address.");
    requireValid(!phone || (/^\+?[\d ().-]+$/.test(phone) && /^\d{7,15}$/.test(phone.replace(/\D/g,""))),
        "Enter a phone number with 7 to 15 digits.");
    const values = [name,email,phone,field("address",1000)];
    if (supplier) {
        const gst = field("gst_number",15)?.toUpperCase() || null;
        requireValid(!gst || /^[A-Z0-9]{15}$/.test(gst),"Enter 15 letters or digits for the GST number.");
        values.push(field("contact_person",150),gst);
    }
    return values;
}

// Identifiers are fixed here. Only bind parameters carry client input.
for (const [table, type, party] of [
    ["suppliers","purchase","supplier"], ["customers","sales","customer"]
]) {
    const path = "/" + table;
    const supplier = party === "supplier";
    const fields = ["name","email","phone","address"];
    if (supplier) fields.push("contact_person","gst_number");
    const history = `
        SELECT o.${party}_id AS party_id, o.order_no, o.order_date::text AS date,
               o.status, o.id, b.total, b.paid, b.credit, b.refunded,
               CASE WHEN o.status IN ('draft','pending_approval') THEN NULL
                    WHEN o.status='cancelled' AND b.total=0 THEN NULL
                    ELSE b.outstanding END AS outstanding
        FROM ${type}_orders o JOIN ${type}_balances b ON b.id=o.id`;

    router.use(path,authenticate,authorize(table+".manage"),(req,res,next)=>{
        res.set("Cache-Control","no-store");
        next();
    });

    router.get(path,async (req,res)=>{
        const {rows}=await pool.query(`
            SELECT c.*, coalesce(t.orders,0) AS orders, coalesce(t.balance,0) AS outstanding
            FROM ${table} c LEFT JOIN (
                SELECT party_id,count(*)::int AS orders,sum(outstanding) AS balance
                FROM (${history}) h GROUP BY party_id
            ) t ON t.party_id=c.id ORDER BY lower(c.name),c.id`);
        res.json(rows);
    });

    router.get(path+"/:id",async (req,res)=>{
        const {rows:[profile]}=await pool.query(`
            WITH orders AS (${history} WHERE o.${party}_id=$1)
            SELECT c.*, (SELECT coalesce(sum(outstanding),0) FROM orders) AS outstanding,
                coalesce((SELECT json_agg(h ORDER BY h.date DESC,h.id DESC) FROM orders h),'[]') AS orders,
                coalesce((SELECT json_agg(p ORDER BY p.date DESC,p.reference) FROM (
                    SELECT h.order_no,m.reference,m.paid_at::date::text AS date,m.method,m.amount
                    FROM orders h JOIN payments m ON m.${type}_order_id=h.id
                ) p),'[]') AS payments
            FROM ${table} c WHERE c.id=$1`,[req.params.id]);
        if (!profile) return res.status(404).json({message:"Profile not found."});
        res.json(profile);
    });

    async function save(req,res) {
        let sql, values, action;
        if (req.method==="PATCH") {
            const active=req.body?.is_active;
            requireValid(typeof active==="boolean","Provide a boolean is_active value.");
            values=[active,req.params.id];
            sql=`UPDATE ${table} SET is_active=$1 WHERE id=$2`;
            action=active?"activated":"deactivated";
        } else {
            values=contactValues(req.body,supplier);
            const params=fields.map((_,i)=>"$"+(i+1));
            if (req.method==="POST") {
                sql=`INSERT INTO ${table}(${fields.join(",")}) VALUES(${params.join(",")})`;
                action="created";
            } else {
                values.push(req.params.id);
                sql=`UPDATE ${table} SET (${fields.join(",")})=(${params.join(",")}) WHERE id=$${values.length}`;
                action="updated";
            }
        }
        // Both writes succeed or fail together, including duplicate GST errors.
        const {rows:[saved]}=await pool.query(`
            WITH changed AS (${sql} RETURNING *),
            logged AS (
                INSERT INTO activity_logs(user_id,action,entity_type,entity_id,details)
                SELECT $${values.length+1},'${party}.${action}','${table}',id,jsonb_build_object('target',name)
                FROM changed
            ) SELECT * FROM changed`,[...values,req.user.id]);
        if (!saved) return res.status(404).json({message:"Profile not found."});
        res.status(action==="created"?201:200).json(saved);
    }
    router.post(path,save);
    router.put(path+"/:id",save);
    router.patch(path+"/:id/status",save);
}

router.param("id",(req,res,next,id)=>{
    if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id)>9223372036854775807n)
        return res.status(400).json({message:"Invalid profile ID."});
    next();
});
router.use((error,req,res,next)=>{
    if (error.invalidContact) return res.status(400).json({message:error.message});
    if (error.code==="23505" && error.constraint==="suppliers_gst_number_key")
        return res.status(409).json({message:"That GST number belongs to another supplier."});
    next(error);
});

module.exports = router;
