const { notes } = require("../repository");

const TITLE_MAX = 120;
const BODY_MAX = 5000;
const SEARCH_MAX = 100;
const ID = /^[1-9][0-9]{0,9}$/;

// Renvoie la valeur sans espaces autour si c'est une chaîne, sinon une chaîne vide.
function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

// Échappe les caractères spéciaux de LIKE (%, _, \) pour une recherche littérale.
function escapeLike(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

// Extrait le titre et le contenu du formulaire.
function readForm(body) {
  return { title: text(body.title), body: text(body.body) };
}

// Vérifie titre obligatoire et longueurs maximales ; renvoie un message d'erreur ou null.
function validate(form) {
  if (!form.title || form.title.length > TITLE_MAX || form.body.length > BODY_MAX) {
    return `Le titre est obligatoire (${TITLE_MAX} caractères max) et le contenu limité à ${BODY_MAX} caractères.`;
  }
  return null;
}

// Liste les notes de l'utilisateur filtrées par la recherche.
async function list(ownerId, search = "") {
  const q = text(search).slice(0, SEARCH_MAX);
  return { q, notes: await notes.findByOwner(ownerId, `%${escapeLike(q)}%`) };
}

// Renvoie une note de l'utilisateur si l'id est valide.
async function getOwned(ownerId, id) {
  return ID.test(id) ? notes.findOwnedById(ownerId, id) : null;
}

// Crée une note.
async function create(ownerId, form) {
  return notes.create(ownerId, form.title, form.body);
}

// Modifie une note de l'utilisateur.
async function update(ownerId, noteId, form) {
  return notes.updateOwned(noteId, ownerId, form.title, form.body);
}

// Supprime une note de l'utilisateur si l'id est valide.
async function remove(ownerId, noteId) {
  if (!ID.test(noteId)) return 0;
  return notes.removeOwned(noteId, ownerId);
}

module.exports = { TITLE_MAX, BODY_MAX, SEARCH_MAX, readForm, validate, list, getOwned, create, update, remove };
