const router = require("express").Router();
const multer = require("multer");
const sharp = require("sharp");
const pool = require("../config/db");
const authenticate = require("../middleware/authenticate");
const authorize = require("../middleware/authorize");

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 3 * 1024 * 1024, files: 1, fields: 15, fieldSize: 8192 }
}).single("image");

function check(valid, message, status = 400) {
    if (!valid) throw Object.assign(new Error(message), { clientStatus: status });
}

function text(value, label, limit, optional = false) {
    if (optional && value == null) return null;
    check(typeof value === "string" && !value.includes("\0") && (optional || value.trim()) &&
        value.trim().length <= limit, "Enter a valid " + label + " (up to " + limit + " characters).");
    return value.trim() || null;
}

function id(value) {
    check(["number","string"].includes(typeof value) && /^[1-9]\d{0,18}$/.test(value)
        && BigInt(value) <= 9223372036854775807n, "Invalid record ID.");
    return String(value);
}

function decimal(value, stock = false) {
    const pattern = stock ? /^\d{1,13}(\.\d{1,3})?$/ : /^\d{1,16}(\.\d{1,2})?$/;
    check(["string","number"].includes(typeof value) && pattern.test(value),
        stock ? "Enter a non-negative stock level with up to three decimal places."
              : "Enter non-negative prices with up to two decimal places.");
    return String(value);
}

async function imageData(file) {
    if (!file) return null;
    try {
        const image = sharp(file.buffer, { limitInputPixels: 16000000 });
        const meta = await image.metadata();
        if (!["jpeg","png","webp"].includes(meta.format)) throw Error();
        const preview = await image.rotate().resize(320,320,{fit:"inside",withoutEnlargement:true})
            .webp({quality:80}).toBuffer();
        return "data:image/webp;base64," + preview.toString("base64");
    } catch {
        check(false, "Upload a valid JPEG, PNG or WebP image up to 16 megapixels.");
    }
}

// All SQL identifiers below are selected by the server. Values are bound separately.
// Each mutation and its activity log entry commit together in a single SQL statement.
async function change(req,res,table,sql,values,action) {
    const result = await pool.query(`
        WITH changed AS (${sql} RETURNING id,name),
        logged AS (
            INSERT INTO activity_logs(user_id,action,entity_type,entity_id,details)
            SELECT $${values.length+1},'${table}.${action}','${table}',id,jsonb_build_object('target',name)
            FROM changed
        ) SELECT id FROM changed`, [...values,req.user.id]);
    check(result.rowCount,"Record not found.",404);
    res.status(action==="created" ? 201 : 200).json(result.rows[0]);
}

for (const [table,foreign,extra] of [
    ["categories","category_id","description"], ["units","unit_id","symbol"]
]) {
    const path = "/" + table;
    const manage = authorize(table+".manage");
    router.get(path,authenticate,authorize("products.read","products.manage",table+".manage"),async (req,res)=>{
        const result = await pool.query(`
            SELECT t.*, count(p.id)::int AS product_count FROM ${table} t
            LEFT JOIN products p ON p.${foreign}=t.id GROUP BY t.id ORDER BY lower(t.name)`);
        res.json(result.rows);
    });

    async function save(req,res) {
        const name = text(req.body?.name,"name",100);
        const value = extra==="symbol" ? text(req.body?.symbol,"symbol",16)
            : text(req.body?.description,"description",1000,true);
        if (req.method==="POST") {
            return change(req,res,table,`INSERT INTO ${table}(name,${extra}) VALUES($1,$2)`,[name,value],"created");
        }
        return change(req,res,table,`UPDATE ${table} SET name=$1,${extra}=$2 WHERE id=$3`,
            [name,value,id(req.params.id)],"updated");
    }
    router.post(path,authenticate,manage,save);
    router.put(path+"/:id",authenticate,manage,save);
    router.delete(path+"/:id",authenticate,manage,(req,res)=>
        change(req,res,table,`DELETE FROM ${table} WHERE id=$1`,[id(req.params.id)],"deleted"));
}

const read = authorize("products.read","products.manage");
const manage = authorize("products.manage");
async function products(req,res) {
    const showCost = req.user.permissions.some(p=>["products.manage","purchases.read","dashboard.full"].includes(p));
    const result = await pool.query(`
        SELECT p.id,p.name,p.sku,p.barcode,p.description,p.category_id,p.unit_id,p.selling_price,
               p.minimum_stock,p.is_active,p.created_at,p.image_url,c.name AS category,u.name AS unit,
               u.symbol ${showCost ? ",p.purchase_price" : ""}
        FROM products p JOIN categories c ON c.id=p.category_id JOIN units u ON u.id=p.unit_id
        WHERE ($1::bigint IS NULL OR p.id=$1) ORDER BY lower(p.name),p.id`,
        [req.params.id ? id(req.params.id) : null]);
    if (req.params.id) check(result.rowCount,"Product not found.",404);
    res.json(req.params.id ? result.rows[0] : result.rows);
}

async function saveProduct(req,res) {
    const body = req.body || {};
    const fields = [
        text(body.name,"product name",150),text(body.sku,"SKU",64),text(body.barcode,"barcode",100,true),
        text(body.description,"description",2000,true),id(body.category_id),id(body.unit_id),
        decimal(body.purchase_price),decimal(body.selling_price),decimal(body.minimum_stock ?? 0,true),
        await imageData(req.file)
    ];
    if (req.method==="POST") {
        return change(req,res,"products",`INSERT INTO products(name,sku,barcode,description,category_id,
            unit_id,purchase_price,selling_price,minimum_stock,image_url)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,fields,"created");
    }
    return change(req,res,"products",`UPDATE products SET name=$1,sku=$2,barcode=$3,description=$4,
        category_id=$5,unit_id=$6,purchase_price=$7,selling_price=$8,minimum_stock=$9,
        image_url=CASE WHEN $11 THEN NULL ELSE coalesce($10,image_url) END WHERE id=$12`,
        [...fields,!req.file && String(body.remove_image)==="true",id(req.params.id)],"updated");
}

function setStatus(req,res) {
    const active = req.method==="DELETE" ? false : req.body?.is_active;
    check(typeof active==="boolean","Provide a boolean is_active value.");
    return change(req,res,"products","UPDATE products SET is_active=$1 WHERE id=$2",
        [active,id(req.params.id)],active?"activated":"deactivated");
}
router.get("/products",authenticate,read,products);
router.get("/products/:id",authenticate,read,products);
router.post("/products",authenticate,manage,upload,saveProduct);
router.put("/products/:id",authenticate,manage,upload,saveProduct);
router.delete("/products/:id",authenticate,manage,setStatus);
router.patch("/products/:id/status",authenticate,manage,setStatus);

router.use((error,req,res,next)=>{
    if (error.clientStatus) return res.status(error.clientStatus).json({message:error.message});
    if (error instanceof multer.MulterError) return res.status(400).json({message:"Use one image up to 3 MB and check the form fields."});
    if (error.code==="23503") return res.status(409).json({message:req.method==="DELETE"
        ? "Products still use this record. Reassign them before deleting it." : "Choose an existing category and unit."});
    if (error.code==="23505") {
        const field = error.constraint.includes("sku") ? "SKU" : error.constraint.includes("barcode") ? "barcode"
            : error.constraint.includes("symbol") ? "symbol" : "name";
        return res.status(409).json({message:"That " + field + " is already in use."});
    }
    next(error);
});
module.exports = router;
