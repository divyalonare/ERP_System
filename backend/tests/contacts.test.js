const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");

const pool = require("../src/config/db");
const app = require("../src/server");
const jwt = require("jsonwebtoken");

test("contact profiles, balances, updates and role boundaries", async t => {
    const db = await pool.connect();
    await db.query("BEGIN");
    t.after(async () => {
        await db.query("ROLLBACK");
        db.release();
        await pool.end();
    });
    // Roll back individual SQL errors without losing the rest of the test fixture.
    t.mock.method(pool,"query",async (...args)=>{
        await db.query("SAVEPOINT request");
        try {
            const result = await db.query(...args);
            await db.query("RELEASE SAVEPOINT request");
            return result;
        } catch (error) {
            await db.query("ROLLBACK TO SAVEPOINT request");
            throw error;
        }
    });
    const key=randomUUID();
    const {rows:[user]}=await db.query("INSERT INTO users(full_name,email,password_hash) VALUES('Contact tester',$1,'!') RETURNING id",[key+"@example.invalid"]);
    await db.query("INSERT INTO user_roles SELECT $1,id FROM roles WHERE name='Purchase Manager'",[user.id]);
    const sid=randomUUID();
    await db.query("INSERT INTO auth_sessions(id,user_id,expires_at) VALUES($1,$2,now()+interval '5 minutes')",[sid,user.id]);
    const token=jwt.sign({},process.env.JWT_SECRET,{subject:user.id,jwtid:sid,expiresIn:300});
    const server=app.listen(0,"127.0.0.1");
    t.after(()=>server.close());
    await once(server,"listening");
    async function request(path,method="GET",data,status=200) {
        const headers={Authorization:"Bearer "+token};
        const form=data instanceof FormData;
        if (!form) headers["Content-Type"]="application/json";
        const response=await fetch("http://127.0.0.1:"+server.address().port+"/api/"+path,{
            method,headers,body:form?data:JSON.stringify(data)
        });
        const result=await response.json();
        assert.equal(response.status,status,path+" "+(result.message||""));
        return result;
    }

    const contact={name:key,phone:"+91 99999 99999",email:"buyer@example.invalid",address:"Office 1"};
    const gst=key.replaceAll("-","").slice(0,15);
    const supplier=await request("suppliers","POST",{...contact,gst_number:gst},201);
    assert.equal(supplier.gst_number,gst.toUpperCase());
    await request("suppliers","POST",{name:"Duplicate",gst_number:gst.toUpperCase()},409);
    await request("suppliers","POST",{name:"  "},400);
    await request("customers","GET",undefined,403);
    const path="suppliers/"+supplier.id;
    await request(path,"PUT",{...contact,contact_person:"Buyer",gst_number:gst});
    await request(path+"/status","PATCH",{is_active:"false"},400);
    const {rows:[wh]}=await db.query("INSERT INTO warehouses(name) VALUES($1) RETURNING id",[key]);
    const {rows:[cat]}=await db.query("INSERT INTO categories(name) VALUES($1) RETURNING id",[key]);
    const {rows:[product]}=await db.query(`INSERT INTO products(name,sku,category_id,unit_id,purchase_price,selling_price)
        SELECT $1,$1,$2,id,20,30 FROM units LIMIT 1 RETURNING id`,[key,cat.id]);
    const {rows:[po]}=await db.query("INSERT INTO purchase_orders(order_no,supplier_id,warehouse_id) VALUES($1,$2,$3) RETURNING id",[key,supplier.id,wh.id]);
    await db.query("INSERT INTO purchase_order_items(order_id,product_id,qty,unit_price) VALUES($1,$2,5,20)",[po.id,product.id]);
    await db.query("UPDATE purchase_orders SET status='pending_approval' WHERE id=$1",[po.id]);
    assert.equal(Number((await request(path)).outstanding),0);
    await db.query("UPDATE purchase_orders SET status='approved',approved_by=$2 WHERE id=$1",[po.id,user.id]);
    await db.query("INSERT INTO payments(reference,purchase_order_id,amount,method) VALUES($1,$2,40,'upi')",[key,po.id]);
    await request(path+"/status","PATCH",{is_active:false});
    const profile=await request(path);
    assert.equal(profile.is_active,false);
    assert.equal(profile.contact_person,"Buyer");
    assert.equal(profile.orders.length,1);
    assert.equal(profile.payments[0].amount,40);
    assert.equal(Number(profile.outstanding),60);
    assert.equal(Number((await request("suppliers")).find(row=>row.id===supplier.id).outstanding),60);
    await request(path+"/status","PATCH",{is_active:true});
    await db.query("UPDATE user_roles SET role_id=(SELECT id FROM roles WHERE name='Sales Executive') WHERE user_id=$1",[user.id]);
    await request(path,"GET",undefined,403);
    await request("customers","POST",{...contact,email:"invalid"},400);
    const customer=await request("customers","POST",contact,201);
    const customerPath="customers/"+customer.id;
    await request(customerPath,"PUT",{...contact,name:"Changed"});
    assert.equal((await request(customerPath)).name,"Changed");
    assert.deepEqual((await request(customerPath)).payments,[]);
    await request("customers/invalid","GET",undefined,400);
    const logs=await db.query("SELECT action FROM activity_logs WHERE user_id=$1",[user.id]);
    assert.equal(logs.rowCount,6);
});
