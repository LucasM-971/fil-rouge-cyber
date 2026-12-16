const { httpError } = require("../lib/errors");
const { log } = require("../lib/logger");

// Fermé par défaut : l'accès n'est accordé que si la vérification renvoie exactement true.
// Toute exception pendant la vérification est journalisée et vaut refus (403), jamais accès.
function evaluate(req, name, check) {
  try {
    return check() === true ? "allow" : "deny";
  } catch (error) {
    log("error", { event: "access.check_failed", check: name, method: req.method, path: req.path, message: error.message, stack: error.stack, ip: req.ip });
    return "error";
  }
}

// Middleware : laisse passer les utilisateurs connectés ; sinon redirige vers /login (GET) ou renvoie 401.
function requireAuth(req, res, next) {
  const decision = evaluate(req, "auth", () => Number.isInteger(req.user?.id) && req.user.id > 0);
  if (decision === "allow") return next();
  if (decision === "error") return next(httpError(403, "check_failed.auth"));
  if (req.method === "GET" || req.method === "HEAD") return res.redirect(303, "/login");
  next(httpError(401, "auth.required"));
}

// Fabrique un middleware qui n'autorise que les utilisateurs ayant le rôle demandé (sinon 403).
function requireRole(role) {
  return function checkRole(req, res, next) {
    const decision = evaluate(req, `role.${role}`, () => typeof req.user?.role === "string" && req.user.role === role);
    if (decision === "allow") return next();
    next(httpError(403, decision === "error" ? `check_failed.role.${role}` : `role.${role}_required`));
  };
}

module.exports = { requireAuth, requireRole, evaluate };
