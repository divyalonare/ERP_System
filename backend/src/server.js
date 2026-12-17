const express = require("express");
const cors = require("cors");
const pool = require("./config/db");

const app = express();

const PORT = process.env.PORT || 5000;

app.use(cors({
    origin: "http://localhost:5173"
}));

app.use(express.json());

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

app.listen(PORT, "localhost", () => {
    console.log(`API listening at http://localhost:${PORT}`);
});