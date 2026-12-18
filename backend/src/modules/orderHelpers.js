const pool = require("../config/db");

function check(condition,message,status=400) {
    if (!condition) throw Object.assign(new Error(message),{orderStatus:status});
}
function id(value) {
    check(["string","number"].includes(typeof value) && /^[1-9]\d{0,18}$/.test(value)
        && BigInt(value)<=9223372036854775807n,"Invalid record ID.");
    return String(value);
}
function text(value,max,optional=false) {
    if (optional && !value) return null;
    check(typeof value==="string" && value.trim() && !value.includes("\0") && value.trim().length<=max,
        "Enter valid text up to "+max+" characters.");
    return value.trim();
}
function date(value) {
    check(typeof value==="string" && /^\d{4}-\d{2}-\d{2}$/.test(value),"Enter a valid date.");
    return value;
}
function decimal(value,quantity=false) {
    const pattern=quantity ? /^\d{1,13}(\.\d{1,3})?$/ : /^\d{1,16}(\.\d{1,2})?$/;
    check(["string","number"].includes(typeof value) && pattern.test(value) && (!quantity || Number(value)>0),
        quantity?"Quantity must be positive with up to three decimal places.":"Enter non-negative amounts with up to two decimal places.");
    return String(value);
}
function lines(items,field) {
    check(Array.isArray(items) && items.length>0,"Add at least one product.");
    const ids=items.map(item=>id(item?.[field]));
    check(new Set(ids).size===ids.length,"Include each product only once.");
    return ids;
}
function write(handler) {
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
async function log(db,user,action,type,record) {
    await db.query(`INSERT INTO activity_logs(user_id,action,entity_type,entity_id,details)
        VALUES($1,$2,$3,$4,$5)`,[user.id,action,type,record.id,{target:record.order_no||record.name}]);
}
async function notify(db,order,kind,message,permission) {
    await db.query(`INSERT INTO notifications(user_id,kind,message,entity_id)
        SELECT DISTINCT u.id,$1::text,$2::text,$3::bigint FROM users u JOIN user_roles ur ON ur.user_id=u.id
        JOIN role_permissions rp ON rp.role_id=ur.role_id JOIN permissions p ON p.id=rp.permission_id
        WHERE u.is_active AND p.code=$4`,[kind,order.order_no+" "+message,order.id,permission]);
}

module.exports = {check,id,text,date,decimal,lines,write,log,notify};
