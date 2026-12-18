const router = require("express").Router();
const bcrypt = require("bcryptjs");
const pool = require("../config/db");
const authenticate = require("../middleware/authenticate");
const authorize = require("../middleware/authorize");

const access = ["users.manage", "roles.manage", "permissions.manage"];
router.use(authenticate, authorize("users.manage"), (req,res,next) => {
    res.set("Cache-Control", "no-store");
    next();
});

router.get("/", async (req,res) => {
    const {rows:users} = await pool.query(`
        SELECT u.id,u.full_name,u.email,u.is_active,u.password_hash='!' AS demo,
               ARRAY(SELECT role_id::text FROM user_roles WHERE user_id=u.id ORDER BY role_id) AS roles
        FROM users u ORDER BY lower(u.full_name),u.id`);
    const {rows:roles} = await pool.query(`
        SELECT r.id,r.name,ARRAY(SELECT p.code FROM permissions p JOIN role_permissions rp
        ON p.id=rp.permission_id WHERE rp.role_id=r.id ORDER BY p.code) AS permissions
        FROM roles r ORDER BY r.name`);
    const {rows:permissions} = await pool.query("SELECT code FROM permissions ORDER BY code");
    const {rows:activity} = await pool.query(`
        SELECT l.id,l.created_at,u.full_name AS actor,l.action,l.details->>'target' AS target
        FROM activity_logs l LEFT JOIN users u ON u.id=l.user_id
        ORDER BY l.created_at DESC,l.id DESC LIMIT 200`);
    res.json({users, roles, permissions: permissions.map(p=>p.code), activity});
});

function check(condition,message,status=400) {
    if (!condition) throw Object.assign(new Error(message),{clientStatus:status});
}

function validId(id) {
    return /^[1-9]\d{0,18}$/.test(id) && BigInt(id)<=9223372036854775807n;
}

async function audit(db,actor,action,type,id,target,changes={}) {
    await db.query(`INSERT INTO activity_logs(user_id,action,entity_type,entity_id,details)
        VALUES($1,$2,$3,$4,$5)`,[actor,action,type,id,{target,...changes}]);
}

// Serialize access changes and check the operator again after acquiring the lock.
function write(handler) {
    return async (req,res) => {
        const db = await pool.connect();
        try {
            await db.query("BEGIN");
            await db.query("SELECT pg_advisory_xact_lock(4821303)");
            const {rows} = await db.query(`
                SELECT DISTINCT p.code FROM auth_sessions s JOIN users u ON s.user_id=u.id
                JOIN user_roles ur ON ur.user_id=u.id JOIN role_permissions rp USING(role_id)
                JOIN permissions p ON p.id=rp.permission_id
                WHERE s.id=$1 AND u.is_active AND s.expires_at>now()`,[req.sessionId]);
            check(access.every(code=>rows.some(p=>p.code===code)), "Access management requires all three management permissions.",403);
            const result = await handler(db,req);
            await db.query("COMMIT");
            res.status(req.method==="POST"?201:200).json(result);
        } catch (error) {
            await db.query("ROLLBACK");
            if (error.clientStatus) return res.status(error.clientStatus).json({message:error.message});
            if (error.code==="23505" && error.constraint==="users_email_unique")
                return res.status(409).json({message:"That email is already registered."});
            throw error;
        } finally {
            db.release();
        }
    };
}

async function editable(db,id) {
    check(validId(id),"Invalid account ID.");
    const {rows:[user]} = await db.query(`
        SELECT id,full_name,is_active,password_hash='!' AS demo FROM users WHERE id=$1 FOR UPDATE`,[id]);
    check(user,"Account not found.",404);
    check(!user.demo,"The demonstration account cannot be changed.",403);
    return user;
}

async function saveUser(db,req) {
    const {full_name,email,password,roles} = req.body || {};
    const creating = req.method==="POST";
    let id = req.params.id;
    check(typeof full_name==="string" && full_name.trim() && full_name.length<=100 && !full_name.includes("\0"),"Enter a name of up to 100 characters.");
    check(typeof email==="string" && email.length<=255 && !email.includes("\0") &&
        /^[^@\s]+@[^@\s]+$/.test(email.trim()),"Enter a valid email address.");
    check(Array.isArray(roles) && roles.length && roles.every(role=>typeof role==="string" && validId(role)),"Select at least one role.");
    const selected = await db.query("SELECT id,name FROM roles WHERE id=ANY($1::bigint[])",[roles]);
    check(selected.rowCount===roles.length,"Choose valid, distinct roles.");
    const fields = [full_name.trim(),email.trim().toLowerCase()];
    if (creating) {
        check(typeof password==="string" && password.length>=12 && password.trim() && Buffer.byteLength(password)<=72,
            "Use at least 12 characters and no more than 72 bytes for the password.");
        const hash = await bcrypt.hash(password,12);
        const {rows} = await db.query("INSERT INTO users(full_name,email,password_hash) VALUES($1,$2,$3) RETURNING id",[...fields,hash]);
        id = rows[0].id;
    } else {
        await editable(db,id);
        if (id===req.user.id) {
            const existing = await db.query("SELECT role_id FROM user_roles WHERE user_id=$1",[id]);
            check(existing.rowCount===roles.length && existing.rows.every(row=>roles.includes(row.role_id)),
                "Another administrator must change your roles.",403);
        }
        await db.query("UPDATE users SET full_name=$1,email=$2 WHERE id=$3",[...fields,id]);
        await db.query("DELETE FROM user_roles WHERE user_id=$1",[id]);
    }
    await db.query("INSERT INTO user_roles(user_id,role_id) SELECT $1,unnest($2::bigint[])",[id,roles]);
    await audit(db,req.user.id,creating?"user.created":"user.updated","users",id,fields[0],
        {roles:selected.rows.map(r=>r.name)});
    return {id};
}

router.post("/",write(saveUser));
router.put("/:id",write(saveUser));
router.patch("/:id/status",write(async (db,req)=>{
    const user=await editable(db,req.params.id);
    const active=req.body?.is_active;
    check(typeof active==="boolean","Provide a boolean is_active value.");
    check(user.id!==req.user.id,"You cannot change your own active status.",403);
    if (user.is_active!==active) {
        await db.query("UPDATE users SET is_active=$1 WHERE id=$2",[active,user.id]);
        if (!active) await db.query("DELETE FROM auth_sessions WHERE user_id=$1",[user.id]);
        await audit(db,req.user.id,active?"user.activated":"user.deactivated","users",user.id,user.full_name);
    }
    return {id:user.id,is_active:active};
}));

router.put("/roles/:id/permissions",write(async (db,req)=>{
    const {id}=req.params;
    const codes=req.body?.permissions;
    check(validId(id) && Array.isArray(codes) && codes.every(code=>typeof code==="string" && !code.includes("\0")),"Invalid role or permissions.");
    const {rows:[role]}=await db.query("SELECT name FROM roles WHERE id=$1",[id]);
    check(role,"Role not found.",404);
    check(access.every(code=>codes.includes(code)===(role.name==="Admin")),"Core user administration is reserved for Admin.",403);
    await db.query("DELETE FROM role_permissions WHERE role_id=$1",[id]);
    const inserted=await db.query(`INSERT INTO role_permissions(role_id,permission_id)
        SELECT $1,id FROM permissions WHERE code=ANY($2::text[])`,[id,codes]);
    check(inserted.rowCount===codes.length,"Choose valid, distinct permissions.");
    await audit(db,req.user.id,"role.permissions_updated","roles",id,role.name,{permissions:codes});
    return {id};
}));
module.exports = router;
