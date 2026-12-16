const { query } = require("../config/db");

// Valide une session (non expirée, non inactive), met à jour sa dernière activité et renvoie l'utilisateur.
async function touch(tokenHash, idleSeconds) {
  const { rows } = await query(
    `UPDATE sessions s
        SET last_seen_at = now()
       FROM users u
      WHERE s.id = $1
        AND u.id = s.user_id
        AND s.expires_at > now()
        AND s.last_seen_at > now() - make_interval(secs => $2)
  RETURNING u.id, u.email, u.role`,
    [tokenHash, idleSeconds]
  );
  return rows[0] || null;
}

// Supprime l'ancienne session du navigateur et toutes les sessions expirées ou inactives.
async function removeExpired(previousTokenHash, idleSeconds) {
  return query(
    `DELETE FROM sessions
      WHERE id = $1
         OR expires_at <= now()
         OR last_seen_at <= now() - make_interval(secs => $2)`,
    [previousTokenHash, idleSeconds]
  );
}

// Crée une session (jeton haché) avec une durée de vie absolue.
async function create(tokenHash, userId, absoluteSeconds) {
  return query(
    "INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))",
    [tokenHash, userId, absoluteSeconds]
  );
}

// Supprime une session (déconnexion).
async function remove(tokenHash) {
  return query("DELETE FROM sessions WHERE id = $1", [tokenHash]);
}

module.exports = { touch, removeExpired, create, remove };
