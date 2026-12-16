const { admin } = require("../repository");

// Renvoie la liste des utilisateurs pour la page d'administration.
async function listUsers() {
  return admin.listUsers();
}

module.exports = { listUsers };
