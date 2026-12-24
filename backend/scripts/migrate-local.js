// Run from backend with node --env-file=.env scripts/migrate-local.js [--commit]
const { Client } = require("pg");
const { isDeepStrictEqual } = require("node:util");
const env = process.env;
const source = new Client({host:"127.0.0.1",port:Number(env.LOCAL_PGPORT || 5432),
    user:env.LOCAL_PGUSER || "postgres",password:env.LOCAL_PGPASSWORD,database:"mini_erp"});
const target = new Client({connectionString:env.DATABASE_URL_UNPOOLED,ssl:{rejectUnauthorized:true}});
const tables = ("roles permissions role_permissions units users user_roles categories products "+
    "suppliers customers warehouses purchase_orders purchase_order_items goods_receipts goods_receipt_items "+
    "sales_orders sales_order_items shipments shipment_items inventory stock_transfers stock_transfer_items "+
    "payments returns return_items stock_movements notifications activity_logs payment_receipts payment_reminder_reads").split(" ");
const rows = async (db,sql,args)=>(await db.query(sql,args)).rows;
function check(ok,message) {
    if(!ok) throw Object.assign(new Error(message),{safe:true});
}
async function migrate(){
    check(env.DATABASE_URL_UNPOOLED && new URL(env.DATABASE_URL_UNPOOLED).hostname.endsWith(".neon.tech"),"Missing direct Neon URL");
    await source.connect();
    await target.connect();
    await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await target.query("BEGIN");
    for(const db of [source,target]) await db.query("SET LOCAL TIME ZONE 'UTC'");
    const schema="SELECT filename,checksum FROM schema_migrations WHERE filename NOT LIKE '%004_sample_data.sql' ORDER BY filename";
    check(isDeepStrictEqual(await rows(source,schema),await rows(target,schema)),"Migration versions differ");
    await target.query("LOCK TABLE "+tables.join(",")+",auth_sessions,schema_migrations IN ACCESS EXCLUSIVE MODE NOWAIT");
    const base=["roles","permissions","role_permissions","units"];
    for(const t of [...tables,"auth_sessions"]){
        if(!base.includes(t)) check(!(await rows(target,"SELECT 1 FROM "+t+" LIMIT 1")).length,"Destination has records in "+t);
    }
    for(const t of base){
        const seed="SELECT to_jsonb(x)-'created_at'-'updated_at' AS data FROM "+t+" x ORDER BY 1";
        const local=await rows(source,seed);
        check((await rows(target,seed)).every(r=>local.some(v=>isDeepStrictEqual(v,r))),"Seed conflict in "+t);
    }
    check((await rows(source,"SELECT 1 FROM users WHERE is_active LIMIT 1")).length,"No active local accounts");
    // Avoid replaying historical stock movements. Foreign-key constraints remain enabled.
    for(const t of tables) await target.query("ALTER TABLE "+t+" DISABLE TRIGGER USER");
    await target.query("TRUNCATE "+tables.join(",")+",auth_sessions");
    for(const t of tables){
        const cols=(await rows(target,"SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND is_generated='NEVER' ORDER BY ordinal_position",[t])).map(r=>'"'+r.column_name.replaceAll('"','""')+'"').join(",");
        const select="SELECT to_jsonb(x)::text AS data FROM "+t+" x";
        const data=(await rows(source,select)).map(r=>r.data).sort();
        for(let i=0;i<data.length;i+=100){
            await target.query("INSERT INTO "+t+" ("+cols+") OVERRIDING SYSTEM VALUE SELECT "+cols+" FROM jsonb_populate_recordset(NULL::"+t+",$1::jsonb)",["["+data.slice(i,i+100).join(",")+"]"]);
        }
        const copy=(await rows(target,select)).map(r=>r.data).sort();
        check(isDeepStrictEqual(data,copy),"Verification failed for "+t);
        console.log(t,data.length);
        await target.query("ALTER TABLE "+t+" ENABLE TRIGGER USER");
    }
    for(const {filename,checksum} of await rows(source,"SELECT filename,checksum FROM schema_migrations WHERE filename LIKE '%004_sample_data.sql'"))
        await target.query("INSERT INTO schema_migrations(filename,checksum) VALUES($1,$2) ON CONFLICT DO NOTHING",[filename,checksum]);
    for(const {sequencename:name} of await rows(target,"SELECT sequencename FROM pg_sequences WHERE schemaname='public'")){
        check(/^[a-z_]+$/.test(name),"Unexpected sequence");
        const [seq]=await rows(source,"SELECT last_value,is_called FROM "+name);
        const next=BigInt(seq.last_value)+(seq.is_called?1n:0n);
        await target.query("ALTER SEQUENCE "+name+" RESTART WITH "+next);
    }
    const commit=process.argv[2]==="--commit";
    await target.query(commit?"COMMIT":"ROLLBACK");
    console.log(commit?"Migration committed":"Dry run rolled back");
}
migrate().catch(e=>{
    console.error(e.safe?e.message:e.code||"Connection or query failed");
    process.exitCode=1;
}).finally(()=>Promise.allSettled([source.end(),target.end()]));
