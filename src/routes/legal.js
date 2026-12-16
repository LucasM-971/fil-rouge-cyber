const express = require("express");
const { COOKIE_NAME, IDLE_SECONDS, ABSOLUTE_SECONDS } = require("../auth/session");
const limits = require("../middleware/rate-limit");

const router = express.Router();

// Les durées affichées viennent des constantes du code : la page ne peut pas dériver de la réalité.
const PRIVACY = {
  updatedAt: "16 décembre 2026",
  controller: "Lucas Mosimann, étudiant en B3 DEV, dans le cadre d'un projet pédagogique",
  contact: "confidentialite@rempart.localhost",
  cookieName: COOKIE_NAME,
  sessionIdleMinutes: IDLE_SECONDS / 60,
  sessionMaxHours: ABSOLUTE_SECONDS / 3600,
  rateLimitMinutes: limits.loginByIp.windowMs / 60000,
  mfaChallengeMinutes: 5,
  logRotation: "3 fichiers de 10 Mo",
};

// GET /confidentialite : politique de confidentialité.
router.get("/confidentialite", (req, res) => {
  res.render("privacy", { title: "Confidentialité", current: "privacy", privacy: PRIVACY });
});

module.exports = router;
