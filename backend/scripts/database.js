const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const { Pool } = require("pg");
const defaultPool = require("../src/config/db");

const pool = process.env.DATABASE_URL_UNPOOLED
    ? new Pool({
        connectionString: process.env.DATABASE_URL_UNPOOLED,
        ssl: { rejectUnauthorized: true }
    })
    : defaultPool;

const action = process.argv[2];
const root = path.resolve(__dirname, "../../database");

async function createAdmin(client, env = process.env) {
    const email = env.ADMIN_EMAIL?.trim().toLowerCase();
    const password = env.ADMIN_PASSWORD;
    if (!email || !/^[^@\s]+@[^@\s]+$/.test(email) || !password ||
        password.length < 12 || Buffer.byteLength(password) > 72) {
        throw Error("Set ADMIN_EMAIL and ADMIN_PASSWORD (12+ characters, up to 72 bytes).");
    }
    const hash = await bcrypt.hash(password, 12);
    const result = await client.query(
        `WITH account AS (
            INSERT INTO users(full_name,email,password_hash) VALUES ($1,$2,$3) RETURNING id
         )
         INSERT INTO user_roles(user_id,role_id)
         SELECT account.id,roles.id FROM account CROSS JOIN roles WHERE roles.name='Admin'`,
        [env.ADMIN_NAME || "Administrator",email,hash]
    );
    if (!result.rowCount) throw Error("Missing Admin role");
}

async function run() {
    if (!["setup","demo","test","admin"].includes(action)) throw Error("Unknown database command");
    const client = await pool.connect();
    const testing = action === "test";
    try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(4821302)");
        if (testing) {
            await client.query("SET LOCAL plpgsql.check_asserts TO on");
            await client.query("CREATE SCHEMA erp_test");
            await client.query("SET LOCAL search_path TO erp_test");
        } else {
            await client.query("SET LOCAL search_path TO public");
        }
        await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
            filename text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz DEFAULT now()
        )`);
        for (const folder of ["migrations","seeds","tests"]) {
            if (folder === "tests" && !testing) continue;
            for (const file of fs.readdirSync(path.join(root,folder)).sort()) {
                if (!file.endsWith(".sql")) continue;
                if (file === "004_sample_data.sql" && !testing && action !== "demo") continue;
                const name = folder + "/" + file;
                const sql = fs.readFileSync(path.join(root,name),"utf8").replaceAll("\r\n","\n");
                const hash = crypto.createHash("sha256").update(sql).digest("hex");
                const { rows } = await client.query("SELECT checksum FROM schema_migrations WHERE filename=$1",[name]);
                if (rows.length) {
                    if (rows[0].checksum !== hash) throw Error("Applied SQL changed: " + name);
                    continue;
                }
                console.log("Running",name);
                await client.query(sql);
                await client.query("INSERT INTO schema_migrations(filename,checksum) VALUES ($1,$2)",[name,hash]);
            }
        }
        if (action === "admin") await createAdmin(client);
        if (testing) {
            const password = crypto.randomBytes(24).toString("hex");
            await createAdmin(client, { ADMIN_EMAIL: "test@example.invalid", ADMIN_PASSWORD: password });
            const { rows } = await client.query(`
                SELECT password_hash FROM users u JOIN user_roles ur ON u.id=ur.user_id
                JOIN roles r ON r.id=ur.role_id
                WHERE u.email='test@example.invalid' AND u.is_active AND r.name='Admin'`);
            if (!rows.length || !(await bcrypt.compare(password, rows[0].password_hash))) {
                throw Error("Admin creation failed");
            }
        }
        await client.query(testing ? "ROLLBACK" : "COMMIT");
        console.log(testing ? "Checks passed. Test schema rolled back." : "Database command completed.");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

run().catch(error => {
    console.error(error.message, error.where || "", error.position || "");
    process.exitCode = 1;
}).finally(() => pool.end());

