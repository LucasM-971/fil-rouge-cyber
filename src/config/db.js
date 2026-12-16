const { Pool } = require("pg");
const { log } = require("../lib/logger");

const pool = new Pool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionTimeoutMillis: 3000,
});

// Journalise les erreurs de connexion inattendues du pool sans faire planter l'application.
pool.on("error", (err) => log("error", { source: "db", message: err.message }));

// Exécute une requête SQL paramétrée (protège des injections SQL).
function query(text, params = []) {
  return pool.query(text, params);
}

// Ferme toutes les connexions à la base.
function close() {
  return pool.end();
}

module.exports = { query, close };
