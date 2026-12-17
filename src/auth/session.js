const { randomBytes, createHash, createHmac } = require("node:crypto");
const { sessions } = require("../repository");

const SECURE = process.env.COOKIE_SECURE !== "false";
// Préfixe __Host- : le navigateur n'accepte le cookie que s'il est Secure, en Path=/ et sans Domain
// (aucun sous-domaine ne peut l'écraser). Sans HTTPS le préfixe serait refusé : on le retire alors.
const COOKIE_NAME = SECURE ? "__Host-rempart_sid" : "rempart_sid";
const IDLE_SECONDS = 30 * 60;
const ABSOLUTE_SECONDS = 8 * 60 * 60;

const cookieOptions = {
  httpOnly: true,
  secure: SECURE,
  sameSite: "lax",
  path: "/",
};

// Hache le jeton de session en SHA-256 : seule l'empreinte est stockée en base.
function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

// Jeton CSRF dérivé du jeton de session (HMAC) : propre à la session, jamais stocké, et impossible
// à calculer sans le cookie HttpOnly.
function csrfTokenFor(sessionToken) {
  return createHmac("sha256", sessionToken).update("csrf").digest("base64url");
}

// Lit le jeton de session dans l'en-tête Cookie de la requête.
function readToken(req) {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const [name, value] = part.trim().split("=");
    if (name === COOKIE_NAME) return value;
  }
  return null;
}

// Middleware : charge l'utilisateur connecté depuis le cookie de session, ou efface un cookie invalide.
async function loadSession(req, res, next) {
  const token = readToken(req);
  if (!token) return next();

  const session = await sessions.touch(hashToken(token), IDLE_SECONDS);

  if (!session) {
    res.clearCookie(COOKIE_NAME, cookieOptions);
    return next();
  }

  req.user = session;
  req.csrfToken = csrfTokenFor(token);
  res.locals.csrfToken = req.csrfToken;
  res.locals.user = req.user;
  res.set("Cache-Control", "no-store");
  next();
}

// Ouvre une nouvelle session (nouveau jeton, anti-fixation) et pose le cookie.
async function startSession(req, res, userId) {
  const previous = readToken(req);
  await sessions.removeExpired(previous ? hashToken(previous) : null, IDLE_SECONDS);

  const token = randomBytes(32).toString("base64url");
  await sessions.create(hashToken(token), userId, ABSOLUTE_SECONDS);
  res.cookie(COOKIE_NAME, token, { ...cookieOptions, maxAge: ABSOLUTE_SECONDS * 1000 });
}

// Efface le cookie de session dans le navigateur.
function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, cookieOptions);
}

// Déconnecte : supprime la session en base et efface le cookie.
async function endSession(req, res) {
  const token = readToken(req);
  if (token) await sessions.remove(hashToken(token));
  clearSessionCookie(res);
}

module.exports = { COOKIE_NAME, csrfTokenFor, IDLE_SECONDS, ABSOLUTE_SECONDS, loadSession, startSession, endSession, clearSessionCookie };
