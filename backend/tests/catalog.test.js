const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const sharp = require("sharp");
const pool = require("../src/config/db");
const app = require("../src/server");
const jwt = require("jsonwebtoken");

test("catalog permissions, images, integrity and history", async t => {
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
    const {rows:[user]}=await db.query("INSERT INTO users(full_name,email,password_hash) VALUES('Catalog tester',$1,'!') RETURNING id",[key+"@example.invalid"]);
    await db.query("INSERT INTO user_roles SELECT $1,id FROM roles WHERE name='Inventory Manager'",[user.id]);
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
    const cat=await request("categories","POST",{name:key},201);
    const unit=await request("units","POST",{name:key,symbol:key.slice(0,12)},201);
    await request("categories/"+cat.id,"PUT",{name:key+" edited"});
    await request("units/"+unit.id,"PUT",{name:key+" edited",symbol:key.slice(-12)});
    const product={category_id:cat.id,unit_id:unit.id,name:"Coffee",sku:key,purchase_price:"120.50",selling_price:"150",minimum_stock:"2.125"};
    const upload=buffer=>{
        const form=new FormData();
        for(const [k,v] of Object.entries(product)) form.set(k,v);
        form.set("image",new Blob([buffer],{type:"image/png"}),"coffee.png");
        return form;
    };
    await request("products","POST",upload("invalid"),400);
    await request("products","POST",{...product,minimum_stock:-1},400);
    await request("products","POST",{...product,purchase_price:"1.234"},400);
    const png=await sharp({create:{width:8,height:8,channels:3,background:"#4097aa"}}).png().toBuffer();
    const {id}=await request("products","POST",upload(png),201);
    const path="products/"+id;
    await request("products","POST",{...product,sku:key.toUpperCase()},409);
    await request(path,"PUT",{...product,name:"Edited coffee"});
    const details=await request(path);
    assert.match(details.image_url,/^data:image\/webp;base64,/);
    assert.equal(details.name,"Edited coffee");
    await request(path,"PUT",{...product,remove_image:true});
    assert.equal((await request(path)).image_url,null);
    await request(path,"DELETE");
    assert.equal((await request(path)).is_active,false);
    await request("categories/"+cat.id,"DELETE",undefined,409);
    await request("units/"+unit.id,"DELETE",undefined,409);
    await request(path+"/status","PATCH",{is_active:true});
    assert.equal((await request(path)).is_active,true);
    const unused=await request("categories","POST",{name:key+" unused"},201);
    await request("categories/"+unused.id,"DELETE");
    const log=await db.query("SELECT action FROM activity_logs WHERE user_id=$1 AND entity_type='products'",[user.id]);
    assert.equal(log.rowCount,5);
    await db.query("UPDATE user_roles SET role_id=(SELECT id FROM roles WHERE name='Sales Executive') WHERE user_id=$1",[user.id]);
    assert.ok(!("purchase_price" in await request(path)));
    await request(path,"DELETE",undefined,403);
    await request("categories","POST",{name:"Blocked"},403);
});
