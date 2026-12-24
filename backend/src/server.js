const express = require("express");
const cors = require("cors");
const pool = require("./config/db");

const app = express();

const PORT = process.env.PORT || 5000;

const allowedOrigins = (process.env.CORS_ORIGIN || "http://localhost:5173")
    .split(",")
    .map(origin => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

app.use(cors({
    origin(origin, callback) {
        if (!origin || allowedOrigins.includes("*") || allowedOrigins.includes(origin.replace(/\/+$/, ""))) {
            return callback(null, true);
        }
        return callback(new Error("CORS origin not allowed"));
    }
}));

app.use(express.json());
app.use("/api/auth", require("./modules/auth/auth.routes"));
app.use("/api/users", require("./modules/users"));
app.use("/api", require("./modules/catalog"));
app.use("/api", require("./modules/contacts"));
app.use("/api", require("./modules/purchases"));
app.use("/api", require("./modules/returns"));
app.use("/api/payments", require("./modules/payments"));
app.use("/api/sales", require("./modules/sales"));
app.use("/api/inventory", require("./modules/inventory"));
app.use("/api", require("./modules/dashboard"));

app.get("/api/health", async (req, res) => {
    try {
        await pool.query("SELECT 1");

        res.status(200).json({
            message: "ERP API and database are connected"
        });

    } catch (error) {
        console.error("Database connection failed:", error.message);

        res.status(503).json({
            message: "Database unavailable"
        });
    }
});

app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === "entity.parse.failed") {
        return res.status(400).json({ message: "Invalid JSON body." });
    }
    if (error.status >= 400 && error.status < 500) {
        return res.status(error.status).json({ message: "Invalid request." });
    }
    console.error("Request failed", error.code || error.name);
    res.status(500).json({ message: "Internal server error." });
});

if (require.main === module) {
    app.listen(PORT, "localhost", () => {
        console.log(`API listening at http://localhost:${PORT}`);
    });
}

module.exports = app;
