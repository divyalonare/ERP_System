const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const bcrypt = require("bcryptjs");
const pool = require("../src/config/db");
const app = require("../src/server");

test("sales availability, partial shipments, cancellation, invoices and permissions",async t=>{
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
        const data=response.status===204 ? {} : await response.json();
        assert.equal(response.status,status,path+" "+(data.message || ""));
        return data;
    }
    token=(await request("auth/login","POST",{email,password})).token;

    const role=name=>db.query("UPDATE user_roles SET role_id=(SELECT id FROM roles WHERE name=$1) WHERE user_id=$2",[name,admin.id]);
    const key=randomUUID();
    await request("warehouses","POST",{name:key},403);
    await role("Inventory Manager");
    const wh=await request("warehouses","POST",{name:key},201);
    await request("warehouses/"+wh.id,"PUT",{name:key,address:"Dock 1"});
    await request("purchases","GET",undefined,403);
    await role("Purchase Manager");
    const supplier=await request("suppliers","POST",{name:key},201);
    const {rows:[category]}=await db.query("INSERT INTO categories(name) VALUES($1) RETURNING id",[key]);
    const {rows:products}=await db.query(`INSERT INTO products(name,sku,category_id,unit_id,purchase_price,selling_price)
        SELECT $1||n,$1||n,$2,(SELECT id FROM units LIMIT 1),10,20 FROM generate_series(1,2) n RETURNING id`,[key,category.id]);

    await request("sales","GET",undefined,403);
    for (const product of products)
        await db.query("SELECT adjust_stock($1,$2,6,'adjust',$3,$4,'Initial stock')",[wh.id,product.id,key,admin.id]);
    await role("Sales Executive");
    const customer=await request("customers","POST",{name:key},201);
    const options=await request("sales/options");
    assert.equal(options.products.find(p=>p.id===products[0].id).price,"20.00");
    const body={customer_id:customer.id,warehouse_id:wh.id,order_date:options.today,request_id:key,
        items:products.map(p=>({product_id:p.id,qty:4,unit_price:20,discount:4,tax:2}))};
    const first=await request("sales","POST",body,201);
    await request("sales","POST",body,409);
    const path="sales/"+first.id;
    const transition=(status,expected=200)=>request(path+"/status","PUT",{status},expected);
    await request(path,"PUT",body);
    const draft=await request(path);
    assert.equal(Number(draft.total),156);
    await role("Admin");
    await transition("confirmed",403);
    await role("Sales Executive");
    await transition("confirmed");
    await request(path,"PUT",body,409);
    const available=async()=>Number((await request("sales/availability/"+wh.id))[products[0].id]);
    assert.equal(await available(),2);
    const second=await request("sales","POST",{...body,request_id:randomUUID()},201);
    await request("sales/"+second.id+"/status","PUT",{status:"confirmed"},409);
    await transition("processing");
    const ship=(reference,qty,expected=201)=>request(path+"/shipments","POST",{
        reference,items:draft.items.map((line,i)=>({order_item_id:line.id,qty:qty[i]}))
    },expected);
    await ship(key,[1,5],409);
    assert.equal((await request(path)).shipments.length,0);
    assert.equal((await ship(key,[1,2])).status,"partially_shipped");
    await ship(key,[1,1],409);
    await request(path+"/invoice","POST",{},409);
    await transition("cancelled");
    assert.equal(await available(),5);
    const partial=await request(path+"/invoice","POST",{},201);
    assert.equal(Number(partial.total),58.5);
    const next="sales/"+second.id;
    await request(next+"/status","PUT",{status:"confirmed"});
    const items=(await request(next)).items.map(line=>({order_item_id:line.id,qty:4}));
    await request(next+"/shipments","POST",{reference:key+"2",items},201);
    await request(next+"/status","PUT",{status:"delivered"});
    const invoice=await request(next+"/invoice","POST",{},201);
    await request("customers/"+customer.id,"PUT",{name:"Renamed"});
    assert.deepEqual(await request(next+"/invoice","POST",{},201),invoice);
    assert.equal(Number(invoice.total),156);
    assert.equal(await available(),1);

    const unpaidReturn={type:"sales",order_id:second.id,product_id:products[0].id,qty:1,
        reference:key,reason:"Damaged",settlement:"refund",resalable:false};
    await request("returns","POST",unpaidReturn,409);
    assert.ok(!(await request("returns")).history.some(row=>row.reference===key));

    const payment={type:"customer",order_id:second.id,reference:key,method:"upi",amount:10};
    const balance=async()=> (await request("payments/orders")).find(row=>row.id===payment.order_id && row.type===payment.type);
    assert.equal((await balance()).payment_status,"unpaid");
    await request("payments","POST",{...payment,type:"supplier"},403);
    await request("payments","POST",{...payment,amount:"1.001"},400);
    const reminderPrefix="customer-"+payment.order_id+"-";
    const reminders=async()=> (await request("notifications")).filter(n=>n.id.startsWith(reminderPrefix));
    const [notice]=await reminders();
    assert.equal(notice.kind,"pending_payment");
    assert.equal(notice.read_at,null);
    assert.equal((await reminders()).length,1);
    const unread=async()=> (await request("notifications/unread")).count;
    const previous=await unread();
    await request("notifications/"+notice.id+"/read","PATCH",undefined,204);
    assert.ok((await reminders())[0].read_at);
    assert.equal(await unread(),previous-1);
    await request("notifications/read","PATCH",undefined,204);
    assert.equal(await unread(),0);
    await db.query("UPDATE payment_reminder_reads SET read_at=now()-interval '1 day' WHERE user_id=$1",[admin.id]);
    assert.equal((await reminders())[0].read_at,null);
    const receipt=await request("payments","POST",payment,201);
    await request("payments","POST",payment,409);
    assert.equal((await balance()).payment_status,"partially_paid");
    assert.equal(Number((await balance()).outstanding),146);
    const finalPayment={...payment,reference:key+"-2",method:"cash",amount:146};
    await request("payments","POST",{...finalPayment,amount:156},409);
    await request("payments","POST",finalPayment,201);
    assert.equal((await balance()).payment_status,"paid");
    assert.equal((await reminders()).length,0);
    const history=await request("payments");
    assert.ok(history.every(row=>row.type===payment.type));
    assert.deepEqual(history.find(row=>row.id===receipt.id),receipt);
    await role("Admin");
    await request("payments","POST",payment,403);
    assert.ok((await request("payments")).some(row=>row.id===receipt.id));

    const returned={type:"sales",order_id:payment.order_id,product_id:products[0].id,
        reference:key,qty:1,reason:"Wrong item",settlement:"refund",resalable:true};
    await request("returns","POST",returned,403);
    await role("Sales Executive");
    const stockNow=async()=>Number((await db.query("SELECT on_hand FROM inventory WHERE warehouse_id=$1 AND product_id=$2",[wh.id,products[0].id])).rows[0].on_hand);
    const before=await stockNow();
    const optionsForReturn=await request("returns");
    assert.ok(optionsForReturn.eligible.some(r=>r.order_id===payment.order_id && r.product_id===products[0].id));
    await request("returns","POST",{...returned,qty:5},409);
    const posted=await request("sales/"+second.id+"/returns","POST",{...returned,type:undefined,order_id:undefined},201);
    assert.equal(Number(posted.amount),19.5);
    assert.equal(await stockNow(),before+1);
    await request("returns","POST",returned,409);
    await request("returns","POST",{...returned,reference:key+"credit",resalable:false,settlement:"credit"},201);
    assert.equal(await stockNow(),before+1);
    assert.equal(Number((await balance()).credit),Number(posted.amount));
    assert.equal((await request("returns")).history.filter(r=>r.reference===key).length,1);
    await request("returns","POST",{...returned,reference:key+"bad",qty:3},409);
});
