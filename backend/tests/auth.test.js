const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const bcrypt = require("bcryptjs");
const pool = require("../src/config/db");
const app = require("../src/server");

test("login, profile, deactivation and logout", async (t) => {
    const db = await pool.connect();
    t.after(async () => {
        await db.query("ROLLBACK");
        db.release();
        await pool.end();
    });
    await db.query("BEGIN");
    // All HTTP handlers share this test transaction.
    t.mock.method(pool, "query", db.query.bind(db));
    const email = randomUUID() + "@example.invalid";
    const password = randomUUID();
    const { rows: [user] } = await db.query(
        "INSERT INTO users(full_name,email,password_hash) VALUES ('Test',$1,$2) RETURNING id",
        [email, await bcrypt.hash(password, 12)]
    );
    await db.query("INSERT INTO user_roles SELECT $1,id FROM roles WHERE name='Admin'", [user.id]);
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const base = "http://127.0.0.1:" + server.address().port + "/api/auth/";
    function request(path, body, token) {
        return fetch(base + path, {
            method: path === "me" ? "GET" : "POST",
            headers: { "Content-Type": "application/json", Authorization: token ? "Bearer " + token : "" },
            body: JSON.stringify(body)
        });
    }
    assert.equal((await request("login", {})).status, 400);
    assert.equal((await request("login", {email, password:"wrong"})).status, 401);
    assert.equal((await request("me")).status, 401);
    const response = await request("login", {email:email.toUpperCase(), password});
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.deepEqual(data.user.roles, ["Admin"]);
    assert.ok(data.user.permissions.includes("users.manage"));
    assert.ok(!("password_hash" in data.user));
    const profile = () => request("me", undefined, data.token);
    assert.equal((await profile()).status, 200);
    const api = path => fetch(base.replace("auth/", path), {
        headers: { Authorization: "Bearer " + data.token }
    });
    const other=await db.query("INSERT INTO users(full_name,email,password_hash) SELECT 'Other', 'other-'||email,password_hash FROM users WHERE id=$1 RETURNING id",[user.id]);
    const foreign=await db.query("INSERT INTO notifications(user_id,kind,message) VALUES($1,'purchase','Private alert') RETURNING id",[other.rows[0].id]);
    const foreignId=foreign.rows[0].id;
    const patch=path=>fetch(base.replace("auth/",path),{method:"PATCH",headers:{Authorization:"Bearer "+data.token}});
    assert.equal((await patch("notifications/"+foreignId+"/read")).status,404);
    assert.equal((await patch("notifications/read")).status,204);
    assert.equal((await db.query("SELECT read_at FROM notifications WHERE id=$1",[foreignId])).rows[0].read_at,null);
    const dashboard = await (await api("dashboard")).json();
    assert.equal(dashboard.months.length, 12);
    assert.ok("value" in dashboard.counts);
    for(const name of ["sellers","categories","warehouses","movements","customers","suppliers"]){
        assert.ok(dashboard.reports.includes(name));
        const response=await api("dashboard/reports/"+name);
        assert.equal(response.status,200);
        const rows=await response.json();
        assert.ok(Array.isArray(rows));
        if(["customers","suppliers"].includes(name)){
            const key=name==="customers"?"receivable":"payable";
            assert.equal(rows.reduce((sum,row)=>sum+Math.round(Number(row.outstanding)*100),0),
                Math.round(Number(dashboard.counts[key])*100));
        }
    }
    for (const path of ["reports/sales","reports/purchases","reports/inventory","inventory","products","suppliers","customers","payments","sales","purchases","warehouses","notifications"]) {
        assert.equal((await api(path)).status, 200, path);
    }
    await db.query("UPDATE user_roles SET role_id=(SELECT id FROM roles WHERE name='Sales Executive') WHERE user_id=$1",[user.id]);
    assert.equal((await api("purchases")).status, 403);
    assert.equal((await api("reports/purchases")).status,403);
    const limited = await (await api("dashboard")).json();
    assert.ok(!("purchase" in limited.counts) && !("stock" in limited));
    assert.equal((await api("dashboard/reports/suppliers")).status,403);
    assert.ok(!limited.reports.includes("suppliers"));
    assert.ok(limited.orders.every(order => order.type === "sales"));
    assert.equal((await request("me", undefined, data.token + "x")).status, 401);
    await db.query("UPDATE users SET is_active=false WHERE id=$1", [user.id]);
    assert.equal((await profile()).status, 401);
    assert.equal((await request("login", {email,password})).status, 401);
    await db.query("UPDATE users SET is_active=true WHERE id=$1", [user.id]);
    assert.equal((await request("logout", undefined, data.token)).status, 200);
    assert.equal((await profile()).status, 401);
    const logs = await db.query("SELECT action FROM activity_logs WHERE user_id=$1 ORDER BY id", [user.id]);
    assert.deepEqual(logs.rows.map(row => row.action), ["auth.login", "auth.logout"]);
});
