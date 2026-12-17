const express = require("express");
const adminService = require("../services/admin");
const { requireRole } = require("../middleware/access");
const { log } = require("../lib/logger");

const router = express.Router();

router.use(requireRole("admin"));

// Toute requête admin autorisée est journalisée : qui, quoi, depuis où, avec quel résultat.
router.use((req, res, next) => {
  res.on("finish", () => {
    log("info", { event: "admin.action", adminId: req.user.id, method: req.method, path: req.baseUrl + (req.path === "/" ? "" : req.path), status: res.statusCode, ip: req.ip });
  });
  next();
});

// GET /admin : liste des utilisateurs (réservé aux administrateurs).
router.get("/", async (req, res) => {
  const users = await adminService.listUsers();
  res.render("admin", { title: "Administration", current: "admin", users });
});

module.exports = router;

