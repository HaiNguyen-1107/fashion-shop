const express = require("express");
const router = express.Router();
const {sql, config} = require("../config/db")

router.get("/home",  (req, res) =>{
res.render("home");



} );

module.exports = router;