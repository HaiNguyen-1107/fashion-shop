const express = require("express");
const router = express.Router();
const {sql, config} = require("../config/db")

router.get("/orders", async (req, res) => {
    if (!req.session.user) return res.redirect("/login");

    const userId = req.session.user.UserID;

    try {
        let pool = await sql.connect(config);

        const result = await pool.request()
            .input("UserID", sql.Int, userId)
            .query(`
                SELECT * FROM Orders 
                WHERE UserID = @UserID
                ORDER BY CreatedAt DESC
            `);

        const orders = result.recordset;

        res.render("orders", { orders });

    } catch (err) {
        console.error("LOAD ORDERS ERROR:", err);
        res.send("Lỗi server!");
    }
});

module.exports = router;

