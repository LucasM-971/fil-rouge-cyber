const { query } = require("../config/db");

// Renvoie les 50 fichiers les plus récents d'un utilisateur.
async function findByOwner(ownerId) {
  const { rows } = await query(
    `SELECT id, original_name, mime, size, created_at
       FROM files
      WHERE owner_id = $1
      ORDER BY created_at DESC
      LIMIT 50`,
    [ownerId]
  );
  return rows;
}

// Enregistre en base les métadonnées d'un fichier envoyé.
async function create(id, ownerId, originalName, mime, size) {
  return query(
    "INSERT INTO files (id, owner_id, original_name, mime, size) VALUES ($1, $2, $3, $4, $5)",
    [id, ownerId, originalName, mime, size]
  );
}

// Renvoie un fichier seulement s'il appartient à l'utilisateur (contrôle d'accès), sinon null.
async function findOwnedById(id, ownerId) {
  const { rows } = await query(
    "SELECT id, original_name, mime FROM files WHERE id = $1 AND owner_id = $2",
    [id, ownerId]
  );
  return rows[0] || null;
}

// Supprime un fichier en base seulement s'il appartient à l'utilisateur ; renvoie son id ou null.
async function removeOwned(id, ownerId) {
  const { rows } = await query(
    "DELETE FROM files WHERE id = $1 AND owner_id = $2 RETURNING id",
    [id, ownerId]
  );
  return rows[0] || null;
}

module.exports = { findByOwner, create, findOwnedById, removeOwned };
