const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const bcrypt = require("bcryptjs");
const pool = require("../src/config/db");
const app = require("../src/server");

test("administrator manages accounts, permissions and session revocation",async t=>{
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
    await request("users","GET",undefined,401);
    token=(await request("auth/login","POST",{email,password})).token;
    const directory=await request("users");
    assert.ok(directory.users.every(row=>!("password_hash" in row)));
    const role=directory.roles.find(r=>r.name==="Sales Executive");
    const body={full_name:"Sales test",email:randomUUID()+"@example.invalid",password,roles:[role.id]};
    await request("users","POST",{...body,roles:[]},400);
    const {id}=await request("users","POST",body,201);
    await request("users","POST",{...body,email:body.email.toUpperCase()},409);
    const session=(await request("auth/login","POST",{email:body.email,password})).token;
    await request("users","GET",undefined,403,session);
    await request("users","POST",body,403,session);
    const path="users/"+id;
    await request(path,"PUT",{...body,full_name:"Updated"});
    await request("users/"+admin.id+"/status","PATCH",{is_active:false},403);
    await request("users/"+admin.id,"PUT",body,403);
    const endpoint="users/roles/"+role.id+"/permissions";
    await request(endpoint,"PUT",{permissions:["users.manage"]},403);
    await request(endpoint,"PUT",{permissions:["products.read","invalid"]},400);
    assert.deepEqual((await request("users")).roles.find(r=>r.id===role.id).permissions,role.permissions);
    await request(endpoint,"PUT",{permissions:["products.read"]});
    assert.deepEqual((await request("auth/me","GET",undefined,200,session)).user.permissions,["products.read"]);
    await request(path+"/status","PATCH",{is_active:false});
    await request(path+"/status","PATCH",{is_active:true});
    await request("auth/me","GET",undefined,401,session);
    const after=await request("users");
    assert.equal(after.users.find(row=>row.id===id).full_name,"Updated");
    assert.ok(after.activity.some(row=>row.action==="user.deactivated" && row.target==="Updated"));
});
