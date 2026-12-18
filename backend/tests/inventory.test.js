const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const bcrypt = require("bcryptjs");
const pool = require("../src/config/db");
const app = require("../src/server");

test("stock integrity, alerts, role checks and transfer history",async t=>{
    const db = await pool.connect();
    await db.query("BEGIN");
    t.after(async()=>{
        await db.query("ROLLBACK");
        db.release();
        await pool.end();
    });
    // Keep the route's commits inside the outer rollback-only test transaction.
    const nested = {
        release() {},
        query(sql,values) {
            const statements = { BEGIN:"SAVEPOINT operation", COMMIT:"RELEASE SAVEPOINT operation", ROLLBACK:"ROLLBACK TO SAVEPOINT operation" };
            return db.query(statements[sql] || sql,values);
        }
    };
    t.mock.method(pool,"query",db.query.bind(db));
    t.mock.method(pool,"connect",async()=>nested);
    const email=randomUUID()+"@example.invalid";
    const password=randomUUID();
    const {rows:[admin]}=await db.query("INSERT INTO users(full_name,email,password_hash) VALUES ('Tester',$1,$2) RETURNING id",[email,await bcrypt.hash(password,12)]);
    await db.query("INSERT INTO user_roles SELECT $1,id FROM roles WHERE name='Admin'",[admin.id]);
    const server=app.listen(0,"127.0.0.1");
    t.after(()=>server.close());
    await once(server,"listening");
    let token;
    async function request(path,method="GET",body,status=200,auth=token) {
        const response=await fetch("http://127.0.0.1:"+server.address().port+"/api/"+path,{
            method,headers:{"Content-Type":"application/json", Authorization:"Bearer "+auth},
            body:JSON.stringify(body)
        });
        const data=await response.json();
        assert.equal(response.status,status,path+" "+(data.message || ""));
        return data;
    }
    token=(await request("auth/login","POST",{email,password})).token;

    const role=name=>db.query("UPDATE user_roles SET role_id=(SELECT id FROM roles WHERE name=$1) WHERE user_id=$2",[name,admin.id]);

    const key=randomUUID();
    await role("Inventory Manager");
    const source=await request("warehouses","POST",{name:key},201);
    const dest=await request("warehouses","POST",{name:key+"B"},201);
    const category=await request("categories","POST",{name:key},201);
    const [unit]=await request("units");
    const products=[];
    for(const name of ["A","B"]) {
        const product=await request("products","POST",{name,sku:key+name,category_id:category.id,
            unit_id:unit.id,minimum_stock:3,purchase_price:10,selling_price:15},201);
        products.push(product.id);
    }
    const adjust=(product_id,kind,qty,reference=randomUUID(),expected=201)=>request("inventory/adjustments","POST",
        {product_id,warehouse_id:source.id,kind,qty,reference,reason:"Count check"},expected);
    const [a,b]=products;
    await adjust(a,"increase",10,key);
    await adjust(a,"increase",10,key,409);
    await adjust(b,"increase",10);
    await db.query("SELECT move_stock($1,$2,'reserve',0,2,$3)",[source.id,a,key]);
    await adjust(a,"damage",9,randomUUID(),409);
    await adjust(a,"damage",5);
    await adjust(a,"loss",1);
    const notices=await request("notifications");
    assert.equal(notices.filter(n=>n.message.includes(key)&&n.kind==="low_stock").length,1);
    const transfers="inventory/transfers";
    const body={source_id:source.id,destination_id:dest.id,transfer_no:key,items:products.map(product_id=>({product_id,qty:2}))};
    await request(transfers,"POST",{...body,destination_id:source.id},400);
    const transfer=await request(transfers,"POST",body,201);
    const status=(status,expected=200)=>request(transfers+"/"+transfer.id+"/status","PUT",{status},expected);
    await status("approved",403);
    await role("Admin");
    await status("approved");
    await status("in_transit",403);
    await role("Inventory Manager");
    await adjust(b,"decrease",9);
    await status("in_transit",409);
    const stock=async()=> (await request("inventory")).filter(r=>products.includes(r.product_id));
    assert.equal(Number((await stock()).find(r=>r.product_id===a).available),2);
    await adjust(b,"increase",1);
    await status("in_transit");
    assert.equal((await stock()).length,2);
    await status("cancelled",409);
    await status("received");
    await status("received",409);
    const balance=await stock();
    assert.equal(balance.length,4);
    assert.ok(balance.every(r=>Number(r.available)===(r.warehouse_id===source.id?0:2)));
    const movements=await request("inventory/movements");
    assert.equal(movements.filter(m=>m.reference===key && m.kind.startsWith("transfer_")).length,4);
    const record=(await request(transfers)).find(row=>row.id===transfer.id);
    assert.equal(record.items.length,2);
    assert.equal(record.status,"received");
    const cancelled=await request(transfers,"POST",{...body,source_id:dest.id,destination_id:source.id,transfer_no:key+"-2"},201);
    await request(transfers+"/"+cancelled.id+"/status","PUT",{status:"cancelled"});
    await role("Sales Executive");
    await request(transfers,"GET",undefined,403);
    await adjust(a,"increase",1,key,403);
});
