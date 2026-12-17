const { timingSafeEqual } = require("node:crypto");
const { httpError } = require("../lib/errors");

const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'self'",
  "img-src 'self' data:",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join("; ");

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// Ajoute les en-têtes de sécurité HTTP (CSP, anti-clickjacking, nosniff…) à chaque réponse.
function securityHeaders(req, res, next) {
  res.set({
    "Content-Security-Policy": CONTENT_SECURITY_POLICY,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });
  next();
}

// Protection CSRF : refuse les requêtes modifiantes (POST…) venant d'un autre site.
function sameOriginOnly(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();

  const site = req.get("Sec-Fetch-Site");
  if (site && site !== "same-origin" && site !== "none") return next(httpError(403, "csrf.cross_site"));

  const origin = req.get("Origin");
  if (origin && origin !== `${req.protocol}://${req.get("Host")}`) return next(httpError(403, "csrf.foreign_origin"));

  next();
}

// Vrai si la requête porte le jeton CSRF de la session (champ _csrf ou en-tête X-CSRF-Token).
function hasValidCsrfToken(req) {
  const sent = req.body?._csrf ?? req.get("X-CSRF-Token");
  if (typeof sent !== "string" || typeof req.csrfToken !== "string") return false;
  const a = Buffer.from(sent);
  const b = Buffer.from(req.csrfToken);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Protection CSRF par jeton (en plus de SameSite et de sameOriginOnly) : toute requête modifiante
// d'un utilisateur connecté doit porter le jeton de sa session. Le multipart est vérifié par la route
// d'upload, une fois le corps lu.
function requireCsrfToken(req, res, next) {
  if (SAFE_METHODS.has(req.method) || !req.user) return next();
  if (req.is("multipart/form-data")) return next();
  if (!hasValidCsrfToken(req)) return next(httpError(403, "csrf.bad_token"));
  next();
}

module.exports = { securityHeaders, sameOriginOnly, requireCsrfToken, hasValidCsrfToken };
