const express = require("express");
const multer = require("multer");
const filesService = require("../services/files");
const { MAX_SIZE, ACCEPT } = require("../middleware/upload");
const { hasValidCsrfToken } = require("../middleware/security");
const { httpError } = require("../lib/errors");

const router = express.Router();

const receive = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_SIZE, files: 1, fields: 5, parts: 6 },
}).single("file");

// Affiche la page « Mes fichiers » avec la liste des fichiers de l'utilisateur.
async function renderFiles(req, res, { error = null, status = 200 } = {}) {
  const rows = await filesService.list(req.user.id);
  res.status(status).render("files", { title: "Mes fichiers", current: "files", files: rows, accept: ACCEPT, error });
}

// GET /files : liste des fichiers.
router.get("/files", async (req, res) => {
  await renderFiles(req, res);
});

// POST /files : reçoit un fichier (taille limitée), le vérifie et l'enregistre.
router.post("/files", (req, res, next) => {
  receive(req, res, async (err) => {
    try {
      if (err instanceof multer.MulterError) {
        const tooLarge = err.code === "LIMIT_FILE_SIZE";
        return await renderFiles(req, res, { status: tooLarge ? 413 : 400, error: tooLarge ? "Fichier trop volumineux (2 Mo maximum)." : "Envoi invalide." });
      }
      if (err) throw err;
      if (!hasValidCsrfToken(req)) return next(httpError(403, "csrf.bad_token"));

      const result = await filesService.upload(req.user.id, req.file);
      if (!result.ok) return await renderFiles(req, res, { status: result.status, error: result.reason });
      res.redirect(303, "/files");
    } catch (error) {
      next(error);
    }
  });
});

// GET /files/:id : télécharge un fichier de l'utilisateur, en pièce jointe et sandboxé.
router.get("/files/:id", async (req, res, next) => {
  const file = await filesService.getOwned(req.user.id, req.params.id);
  if (!file) return next();
  res.set({ "Content-Security-Policy": "default-src 'none'; sandbox", "Cache-Control": "private, no-store" });
  res.attachment(file.original_name);
  res.type(file.mime);
  // id validé (UUID v4) et lu en base ; root interdit toute sortie du dossier d'upload
  res.sendFile(file.id, { root: filesService.UPLOAD_DIR, dotfiles: "deny" });
});

// POST /files/:id/delete : supprime un fichier de l'utilisateur.
router.post("/files/:id/delete", async (req, res, next) => {
  const file = await filesService.remove(req.user.id, req.params.id);
  if (!file) return next();
  res.redirect(303, "/files");
});

module.exports = router;
