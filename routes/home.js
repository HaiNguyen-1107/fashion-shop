const express = require("express");
const router = express.Router();
const { sql, config } = require("../config/db")

router.get("/home", async (req, res) => {
    try {
        let pool = await sql.connect(config);

        // Lấy 6 sản phẩm mới nhất
        let newProducts = await pool.request().query(`
            SELECT TOP 6 ProductID, ProductName, Price, Image
            FROM Products
            ORDER BY CreatedAt DESC
        `);

        // Lấy 6 sản phẩm bán chạy (random vì chưa có cột IsFeatured)
        let bestSellers = await pool.request().query(`
            SELECT TOP 6 ProductID, ProductName, Price, Image
            FROM Products
            ORDER BY NEWID()
        `);

        res.render("home", {
            newProducts: newProducts.recordset,
            bestSellers: bestSellers.recordset
        });

    } catch (err) {
        console.log("Lỗi SQL:", err);
        res.render("home", {
            newProducts: [],
            bestSellers: []
        });
    }
});

module.exports = router;