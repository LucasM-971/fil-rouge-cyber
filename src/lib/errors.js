const { randomUUID } = require("node:crypto");
const { log } = require("./logger");

const MESSAGES = {
  400: "La requête n'a pas pu être traitée.",
  401: "Vous devez être connecté pour effectuer cette action.",
  403: "Vous n'avez pas accès à cette ressource.",
  404: "Cette page n'existe pas.",
  413: "Les données envoyées sont trop volumineuses.",
  500: "Une erreur est survenue. Réessayez plus tard.",
};

const TITLES = {
  401: "Connexion requise",
  403: "Accès refusé",
  404: "Page introuvable",
};

// Crée une erreur portant un code HTTP et, pour un refus, sa raison (journalisée, jamais affichée).
function httpError(status, reason = null) {
  return Object.assign(new Error(`HTTP ${status}`), { status, reason });
}

// Nom d'événement de sécurité selon le code de refus.
const DENIED_EVENTS = { 401: "access.unauthenticated", 403: "access.denied" };

// Affiche la page d'erreur avec un message générique adapté au code HTTP.
// Si le rendu lui-même échoue, repli sur un texte brut générique : jamais de détail technique.
function render(res, status, reference = null, details = null) {
  const message = MESSAGES[status] || (status < 500 ? MESSAGES[400] : MESSAGES[500]);
  res.status(status).set("Cache-Control", "no-store");
  res.render("error", { title: TITLES[status] || "Erreur", current: null, message, reference, details }, (error, html) => {
    if (!error) return res.send(html);
    log("error", { event: "error_page.render_failed", status, reference, message: error.message });
    res.type("text/plain").send(reference ? `${message} Référence : ${reference}` : message);
  });
}

// Middleware final : affiche une page 404.
function notFound(req, res) {
  render(res, 404);
}

// Fabrique le gestionnaire d'erreurs global ; la pile d'appel n'est montrée qu'en développement.
function createErrorHandler({ debug }) {
  // Journalise l'erreur et répond avec un message générique ; les 500 reçoivent une référence à citer.
  return function errorHandler(err, req, res, next) {
    if (res.headersSent) return next(err);

    const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
    const context = { status, method: req.method, path: req.path, userId: req.user?.id ?? null };

    if (status < 500) {
      const event = DENIED_EVENTS[status] || "http.client_error";
      log("warn", { event, ...context, reason: err.reason ?? null, ip: req.ip });
      return render(res, status);
    }

    const reference = randomUUID().slice(0, 8);
    log("error", { reference, ...context, message: err.message, stack: err.stack });
    render(res, status, reference, debug ? err.stack : null);
  };
}

module.exports = { httpError, log, notFound, createErrorHandler };
