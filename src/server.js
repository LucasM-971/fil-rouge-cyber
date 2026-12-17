const path = require("node:path");
const express = require("express");
const { securityHeaders, sameOriginOnly, requireCsrfToken } = require("./middleware/security");
const { notFound, createErrorHandler, log } = require("./lib/errors");
const { formatDate, formatSize } = require("./lib/format");
const { loadSession } = require("./auth/session");
const { requireAuth } = require("./middleware/access");
const authRouter = require("./routes/auth");
const notesRouter = require("./routes/notes");
const filesRouter = require("./routes/files");
const adminRouter = require("./routes/admin");
const accountRouter = require("./routes/account");
const healthRouter = require("./routes/health");
const legalRouter = require("./routes/legal");
const { fieldCipher } = require("./lib/field-crypto");

const env = process.env.NODE_ENV || "production";
const PORT = 8000;

// Démarrage refusé sans clé de chiffrement valide, plutôt qu'une 2FA cassée à la première connexion.
fieldCipher();

const app = express();

app.set("env", env);
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.disable("x-powered-by");
app.set("trust proxy", "uniquelocal");
app.locals.formatDate = formatDate;
app.locals.formatSize = formatSize;

app.use(securityHeaders);
app.use(express.static(path.join(__dirname, "..", "public"), { index: false }));
app.use(healthRouter);
app.use(sameOriginOnly);
app.use(express.urlencoded({ extended: false, limit: "16kb" }));
app.use(loadSession);
app.use(requireCsrfToken);

app.use(legalRouter);
app.use(authRouter);
app.use(requireAuth);
app.use(notesRouter);
app.use(filesRouter);
app.use(accountRouter);
app.use("/admin", adminRouter);

app.use(notFound);
app.use(createErrorHandler({ debug: env === "development" }));

// Démarre le serveur HTTP sur le port configuré.
const server = app.listen(PORT, () => log("info", { message: `Rempart écoute sur :${PORT}`, env }));

// Exception hors requête (promesse rejetée sans catch, erreur dans un callback) : l'état du processus
// n'est plus sûr. On journalise puis on s'arrête ; Docker relance un processus propre (restart: unless-stopped).
// Pendant ce temps, rien n'est servi : l'app reste fermée plutôt que de continuer dans un état incertain.
function crash(event) {
  return (error) => {
    log("fatal", { event, message: error?.message ?? String(error), stack: error?.stack });
    process.exitCode = 1;
    server.close();
    setTimeout(() => process.exit(1), 1000).unref();
  };
}
process.on("unhandledRejection", crash("process.unhandled_rejection"));
process.on("uncaughtException", crash("process.uncaught_exception"));

// Arrêt propre : ferme le serveur (fin des requêtes en cours) quand Docker envoie SIGTERM.
process.on("SIGTERM", () => server.close(() => process.exit(0)));
