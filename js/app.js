/* ============================================================
   Ma Bibliothèque : livres audio Audible, bibliothèque papier,
   envies de lecture et propositions.
   Les données vivent dans le navigateur (localStorage) et se
   synchronisent avec un dépôt GitHub privé (voir sync.js).
   ============================================================ */
"use strict";

const CLE_STOCKAGE = "maBibliotheque";
const CLE_UI = "maBibliothequeUI";
const VERSION_APPLI = "102";   // doit correspondre à version.json

/* ---------- Outils ---------- */

const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const aujourdhui = () => new Date().toISOString().slice(0, 10);
const maintenant = () => new Date().toISOString();
const dateCourte = d => d ? new Date(String(d).slice(0, 10) + "T12:00:00").toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "2-digit" }) : "";
const estLienAudibleFr = u => /^https:\/\/(www\.)?audible\.fr\//i.test(String(u || "").trim());
const pluriel = (n, mot) => n + " " + mot + (n > 1 ? "s" : "");

function lireJSON(cle) { try { const v = localStorage.getItem(cle); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
/* Les textes des écrits sont trop lourds pour localStorage (environ 5 Mo) : ils vivent dans IndexedDB. */
const CLES_LOURDES = ["maBibliotheque", "maBibliothequeAvantSynchro"];
let promesseBase = null;
let ecritsPoses = null;   // dernier tableau d'écrits rangé dans IndexedDB
function base() {
  return promesseBase || (promesseBase = new Promise((ok, ko) => {
    const r = indexedDB.open("maBibliotheque", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  }));
}
async function idbPoser(cle, v) {
  const db = await base();
  return new Promise((ok, ko) => { const t = db.transaction("kv", "readwrite"); t.objectStore("kv").put(v, cle); t.oncomplete = () => ok(true); t.onerror = () => ko(t.error); });
}
async function idbLire(cle) {
  const db = await base();
  return new Promise((ok, ko) => { const r = db.transaction("kv").objectStore("kv").get(cle); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
}
function ecrireJSON(cle, valeur) {
  try {
    if (CLES_LOURDES.includes(cle) && valeur && typeof valeur === "object") {
      const { ecrits, ...leger } = valeur;
      // les textes ne sont réécrits que s'ils ont changé, pas à chaque étoile
      if (cle === CLES_LOURDES[0] && Array.isArray(ecrits) && ecrits !== ecritsPoses) {
        ecritsPoses = ecrits;
        idbPoser("ecrits", ecrits).catch(() => { ecritsPoses = null; toast("Impossible d'enregistrer les écrits sur cet appareil."); });
      }
      localStorage.setItem(cle, JSON.stringify(leger));
      return true;
    }
    localStorage.setItem(cle, JSON.stringify(valeur));
    return true;
  } catch (e) { return false; }
}

function idDepuisTitre(titre, prefixe) {
  const base = String(titre).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "livre";
  let id = prefixe + "-" + base, n = 2;
  while (etat.livres.some(l => l.id === id)) id = prefixe + "-" + base + "-" + n++;
  return id;
}

let minuterieToast = null;
function toast(texte) {
  const t = $("#toast");
  t.textContent = texte;
  t.hidden = false;
  clearTimeout(minuterieToast);
  minuterieToast = setTimeout(() => { t.hidden = true; }, 3200);
}

/* ---------- État ---------- */

function etatVide() { return { format: 1, modifieLe: null, credits: { solde: 0 }, livres: [], exclus: [] }; }

function normaliser(d) {
  const e = Object.assign(etatVide(), d || {});
  e.credits = Object.assign({ solde: 0 }, e.credits);
  e.livres = Array.isArray(e.livres) ? e.livres.filter(l => l && l.id && l.titre) : [];
  e.exclus = Array.isArray(e.exclus) ? e.exclus : [];
  return e;
}

let etat = normaliser(lireJSON(CLE_STOCKAGE));
// Les écrits arrivent d'IndexedDB juste après le démarrage ; la synchro les attend.
const ecritsCharges = idbLire("ecrits").then(e => {
  if (Array.isArray(e)) { etat.ecrits = e; ecritsPoses = e; }
  else if (Array.isArray(etat.ecrits)) ecrireJSON(CLE_STOCKAGE, etat); // première fois : on déplace les écrits hors de localStorage
  if (typeof rendre === "function" && document.readyState !== "loading") rendre();
}).catch(() => {});
const ui = Object.assign({ vue: "audible", filtreAudible: "a_ecouter", filtreGenre: "tout", triGenre: "auteur", ongletIdees: "fantasy", affichageGenre: "liste", affichageEcrits: "etagere", ecritChoisi: "", recherche: "" }, lireJSON(CLE_UI) || {});
const ouverts = new Set();
let suppressionEnAttente = null;

function sauverUI() { ecrireJSON(CLE_UI, { vue: ui.vue, filtreAudible: ui.filtreAudible, filtreGenre: ui.filtreGenre, triGenre: ui.triGenre, ongletIdees: ui.ongletIdees, affichageGenre: ui.affichageGenre, affichageEcrits: ui.affichageEcrits, ecritChoisi: ui.ecritChoisi }); }

// À appeler après chaque changement fait par l'utilisateur
function sauvegarder() {
  etat.modifieLe = maintenant();
  if (!ecrireJSON(CLE_STOCKAGE, etat)) toast("Impossible d'enregistrer sur cet appareil : la mémoire du navigateur est pleine ou bloquée.");
  rendre();
  if (typeof planifierSynchro === "function") planifierSynchro();
}

// Remplace tout l'état (synchro ou import), sans relancer de synchro
function adopterEtat(d) {
  etat = normaliser(d);
  ecrireJSON(CLE_STOCKAGE, etat);
  rendre();
}

const livre = id => etat.livres.find(l => l.id === id);
function modifier(id, champs) {
  const l = livre(id);
  if (!l) return;
  Object.assign(l, champs, { maj: maintenant() });
  sauvegarder();
}

/* ---------- Libellés ---------- */

const FILTRES_AUDIBLE = [
  ["a_ecouter", "À écouter"],
  ["ecoute", "Écouté"]
];
const TITRES_VUES = { accueil: "Ma Bibliothèque", audible: "Audible", fantasy: "Fantasy", sf: "Science-fiction", autre: "Autres lectures", envies: "Envies", propositions: "Envies et idées", ecrits: "Mes écrits", reglages: "Réglages" };
const GENRES = { fantasy: "Fantasy", sf: "Science-fiction", autre: "Autres lectures" };
const genreDe = l => l.genre === "fantasy" || l.genre === "sf" ? l.genre : "autre";
const FILTRES_GENRE = [
  ["tout", "Tout"],
  ["audio", "Écouté"],
  ["papier", "Lu (papier)"],
  ["avenir", "À venir"]
];
// Range un livre dans un des filtres des onglets Fantasy / SF
// Nombre de livres réellement écoutés ou lus : chaque tome coché compte.
// Un livre sans liste de tomes compte pour 1 s'il est terminé.
function livresFinis(l) {
  const tomes = Array.isArray(l.tomes) ? l.tomes : [];
  if (tomes.length) return tomes.filter(t => t.ecoute).length;
  return l.statut === "ecoute" || l.statut === "lu" ? 1 : 0;
}
const totalFinis = liste => liste.reduce((n, l) => n + livresFinis(l), 0);

// Unités terminées (un tome coché, ou un livre sans tomes), avec une clé de titre
// pour reconnaître le même livre écouté ET lu en papier.
const cleTitre = t => String(t || "").replace(/\(.*?\)/g, " ").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function unitesFinies(liste) {
  const u = [];
  for (const l of liste) {
    const tomes = Array.isArray(l.tomes) ? l.tomes : [];
    if (tomes.length) tomes.filter(t => t.ecoute).forEach(t => u.push({ cle: cleTitre(t.titre), genre: genreDe(l) }));
    else if (l.statut === "ecoute" || l.statut === "lu") u.push({ cle: cleTitre(l.titre), genre: genreDe(l) });
  }
  return u;
}
const memeLivre = (a, b) => a === b;   // titre exact (sans accents ni parenthèses)
// Lectures uniques : un livre écouté et lu en papier ne compte qu'une fois
function lecturesUniques(audio, papier) {
  const doublons = papier.filter(p => audio.some(a => memeLivre(a.cle, p.cle)));
  return { total: audio.length + papier.length - doublons.length, doublons, papierSeul: papier.filter(p => !doublons.includes(p)) };
}

function categorieGenre(l) {
  // Les propositions restent dans l'onglet Idées
  if (l.statut === "propose" || l.statut === "refuse" || l.statut === "archive") return null;
  if (l.support === "audible") return l.statut === "ecoute" ? "audio" : "avenir";
  if (l.support === "papier") return l.statut === "lu" ? "papier" : "avenir";
  if (l.support === "envie") return "avenir";
  return null;
}
const FORMATS_ENVIE = { audio: "En audio", papier: "En papier", indifferent: "Audio ou papier" };

/* ---------- Carte d'un livre ---------- */

function carteLivre(l) {
  const ouvert = ouverts.has(l.id);
  const tomes = Array.isArray(l.tomes) ? l.tomes : [];
  const faits = tomes.filter(t => t.ecoute).length;
  const motTome = l.support === "papier" ? "lu" : "écouté";
  const meta = [l.auteur, l.narrateur ? "lu par " + l.narrateur : "", l.conseillePar ? "conseillé par " + l.conseillePar : ""].filter(Boolean).map(esc).join(" · ");

  const pastilles = [];
  if (["fantasy", "sf", "autre"].includes(ui.vue)) {
    const sup = { audible: "Audio", papier: "Papier", envie: "Envie" }[l.support];
    if (sup && l.statut !== "propose") pastilles.push(`<span class="pastille support">${sup}</span>`);
  }
  if (l.support === "papier" && l.statut === "en_cours") pastilles.push(`<span class="pastille accent">En cours de lecture</span>`);
  if (l.statut === "propose" && l.axe) {
    // numéro dans son onglet d'Idées (1, 2, 3…), pas le rang global
    const memes = etat.livres.filter(x => x.statut === "propose" && ongletIdee(x) === ongletIdee(l)).sort((a, b) => (a.rang ?? 99) - (b.rang ?? 99));
    const n = memes.indexOf(l) + 1;
    pastilles.push(`<span class="pastille accent">${n ? "n°" + n + " · " : ""}${esc(l.axe)}</span>`);
  }
  if (l.support === "audible" && l.statut !== "propose" && l.statut !== "refuse") {
    pastilles.push(l.verifieFR
      ? `<span class="pastille ok">FR vérifié${l.dateVerif ? " · " + esc(dateCourte(l.dateVerif)) : ""}</span>`
      : `<span class="pastille alerte">Non vérifié FR</span>`);
  }
  if (l.support === "envie") pastilles.push(`<span class="pastille neutre">${esc(FORMATS_ENVIE[l.formatVoulu] || FORMATS_ENVIE.indifferent)}</span>`);
  const totalSerie = Math.max(Number(l.tomesSerie) || 0, tomes.length);
  const manque = totalSerie - tomes.length;
  if (tomes.length) pastilles.push(`<span class="pastille ${manque > 0 ? "accent" : "neutre"}" title="${manque > 0 ? pluriel(manque, "tome") + " de la série ne figure" + (manque > 1 ? "nt" : "") + " pas dans ta liste" : ""}">${faits}/${pluriel(totalSerie, "tome")}</span>`);
  if (l.achat === "credit") pastilles.push(`<span class="pastille neutre">1 crédit</span>`);
  if (l.gaspille) pastilles.push(`<span class="pastille alerte">${esc(l.raison || "crédit gaspillé")}</span>`);
  if (l.rembourse) pastilles.push(`<span class="pastille ok">remboursé</span>`);
  if (l.lien) pastilles.push(`<a class="petit" href="${esc(l.lien)}" target="_blank" rel="noopener">Fiche Audible</a>`);

  const noteVisible = l.statut === "propose" || l.statut === "refuse" || l.support === "envie";
  const panneau = !ouvert ? "" : `
    ${l.resume ? `<p class="resume">${esc(l.resume)}</p>` : ""}
    ${l.notes && !noteVisible ? `<p class="livre-notes">${esc(l.notes)}</p>` : ""}
    ${manque > 0 ? `<p class="doux petit" style="margin:0">La série compte ${pluriel(totalSerie, "tome")} : il t'en manque ${manque}.</p>` : ""}
    <div class="tomes">
      ${tomes.length ? tomes.map((t, i) => `
        <div class="tome${t.ecoute ? " fait" : ""}">
          <span class="num">T${i + 1}</span>
          <label><input type="checkbox" data-act="tome" data-id="${esc(l.id)}" data-i="${i}"${t.ecoute ? " checked" : ""}><span>${esc(t.titre)}</span></label>
          <button class="btn-discret" data-act="tome-suppr" data-id="${esc(l.id)}" data-i="${i}" aria-label="Retirer le tome ${i + 1}">✕</button>
        </div>`).join("") : `<p class="doux petit" style="margin:0">Aucun tome renseigné. Ajoute-les dans l'ordre de la série, cochés quand ils sont ${motTome}s.</p>`}
      <form class="ajout-tome" data-id="${esc(l.id)}">
        <input id="tome-${esc(l.id)}" placeholder="Titre du tome ${tomes.length + 1}" aria-label="Titre du tome suivant" autocomplete="off">
        <button class="btn-sec" type="submit">Ajouter</button>
      </form>
      ${l.tomesSource ? `<p class="doux petit" style="margin:0">${esc(l.tomesSource)}</p>` : ""}
    </div>`;

  const etoiles = (l.statut === "ecoute" || l.statut === "lu") ? `
    <div class="etoiles" aria-label="Ma note">
      ${[1, 2, 3, 4, 5].map(n => `<button data-act="note" data-n="${n}" data-id="${esc(l.id)}" class="${(l.note || 0) >= n ? "on" : ""}" aria-label="${n} sur 5">★</button>`).join("")}
      ${l.dateFin ? `<span class="doux petit">&nbsp;fini le ${esc(dateCourte(l.dateFin))}</span>` : ""}
    </div>` : "";

  const suppr = suppressionEnAttente === l.id
    ? `<span class="rangee petit">Retirer ce livre ? <button class="btn-sec" data-act="suppr-oui" data-id="${esc(l.id)}">Oui, retirer</button><button class="btn-discret" data-act="suppr-non">Annuler</button></span>`
    : `<button class="btn-discret" data-act="suppr" data-id="${esc(l.id)}">Retirer</button>`;

  return `
    <article class="livre">
      <button class="livre-tete" data-act="ouvrir" data-id="${esc(l.id)}" aria-expanded="${ouvert}">
        ${couvertureHTML(l)}
        <span><span class="livre-titre">${esc(l.titre)}</span>${meta ? `<span class="livre-meta">${meta}</span>` : ""}</span>
        <span class="chevron" aria-hidden="true">▶</span>
      </button>
      ${pastilles.length ? `<div class="rangee">${pastilles.join("")}</div>` : ""}
      ${noteSiteHTML(l)}
      ${l.notes && noteVisible ? `<p class="livre-notes">${esc(l.notes)}</p>` : ""}
      ${panneau}
      ${etoiles}
      ${l.avis ? `<p class="mon-avis">« ${esc(l.avis)} »</p>` : (l.statut === "lu" || l.statut === "ecoute") && l.note && ouvert ? `<button class="btn-discret petit" data-act="modifier" data-id="${esc(l.id)}">+ Ajouter mon avis</button>` : ""}
      <div class="rangee">${actionsLivre(l)}<button class="btn-discret" data-act="modifier" data-id="${esc(l.id)}">Modifier</button>${suppr}</div>
    </article>`;
}

// Note des lecteurs relevée sur un site d'avis (Babelio), affichée en étoiles partielles
function noteSiteHTML(l) {
  const n = l.noteSite;
  if (!n || typeof n.valeur !== "number") return "";
  const v = Math.max(0, Math.min(5, n.valeur));
  const val = v.toFixed(2).replace(".", ",");
  return `<div class="note-site">
      <span class="etoiles-site" style="--v:${v}" role="img" aria-label="${val} sur 5">★★★★★</span>
      <span><b>${val}</b>/5 sur ${n.lien ? `<a href="${esc(n.lien)}" target="_blank" rel="noopener">${esc(n.source || "Babelio")}</a>` : esc(n.source || "")}${n.nombre ? ` · ${esc(n.nombre)} notes` : ""}${n.ouvrage ? ` · ${esc(n.ouvrage)}` : ""}</span>
    </div>`;
}

function actionsLivre(l) {
  const id = esc(l.id);
  const solde = etat.credits.solde || 0;
  if (l.support === "audible") {
    if (l.statut === "propose") return `
      <button class="btn" data-act="valider" data-id="${id}">Je l'ajoute à écouter</button>
      ${l.axe === "Redécouverte" ? "" : `<button class="btn-sec" data-act="deja-lu" data-id="${id}">Déjà lu</button>`}
      <button class="btn-discret" data-act="refuser" data-id="${id}">Pas pour moi</button>`;
    if (l.statut === "refuse") return `<button class="btn-sec" data-act="remettre" data-id="${id}">Remettre en proposition</button>`;
    let a = "";
    if (l.statut === "a_ecouter") {
      if (l.achat !== "credit") a += `<button class="btn" data-act="acheter" data-id="${id}"${l.verifieFR && solde > 0 ? "" : " disabled"} title="${l.verifieFR ? (solde > 0 ? "" : "Plus de crédit disponible") : "Vérifie la langue avant d'acheter"}">Utiliser 1 crédit</button>`;
      a += `<button class="btn-sec" data-act="commencer" data-id="${id}">Commencer</button>`;
    } else if (l.statut === "en_cours") {
      a += `<button class="btn" data-act="terminer" data-id="${id}">Terminé</button>`;
    }
    if (l.achat === "credit" && !l.gaspille) a += `<button class="btn-discret" data-act="gaspille" data-id="${id}">Crédit gaspillé</button>`;
    return a;
  }
  if (l.support === "papier") {
    if (l.statut === "a_lire") return `<button class="btn" data-act="lu" data-id="${id}">Lu</button><button class="btn-sec" data-act="commencer-lecture" data-id="${id}">Commencer</button>`;
    return l.statut === "en_cours" ? `<button class="btn" data-act="lu" data-id="${id}">Terminé</button>` : "";
  }
  if (l.support === "envie") return `
    <button class="btn" data-act="valider" data-id="${id}">À écouter sur Audible</button>
    <button class="btn-sec" data-act="achete-papier" data-id="${id}">Acheté en papier</button>
    <button class="btn-sec" data-act="envie-lue" data-id="${id}">Déjà lu</button>`;
  return "";
}

function listeHTML(livres, messageVide) {
  return livres.length ? `<div class="liste">${livres.map(carteLivre).join("")}</div>` : `<div class="vide">${messageVide}</div>`;
}
const parMaj = (a, b) => String(b.maj || "").localeCompare(String(a.maj || ""));
const parTitre = (a, b) => a.titre.localeCompare(b.titre, "fr", { sensitivity: "base" });

function filtresHTML(liste, actif, nomAct, compter) {
  return `<div class="filtres" role="group">${liste.map(([cle, libelle]) =>
    `<button data-act="${nomAct}" data-f="${cle}" aria-pressed="${cle === actif}">${libelle}<span class="n">${compter(cle) || ""}</span></button>`).join("")}</div>`;
}

/* ---------- Vues ---------- */

function vueAudible() {
  const audible = etat.livres.filter(l => l.support === "audible");
  const achetes = audible.filter(l => l.achat === "credit");
  const livresEcoutes = totalFinis(audible.filter(l => l.statut === "ecoute" || l.statut === "en_cours"));
  const compter = s => s === "ecoute" ? livresEcoutes : audible.filter(l => l.statut === s).length;
  if (ui.filtreAudible === "en_cours") ui.filtreAudible = "a_ecouter";   // l'écoute en cours est toujours affichée en haut
  const enCours = audible.filter(l => l.statut === "en_cours").sort(parMaj);
  const affiches = audible.filter(l => l.statut === ui.filtreAudible).sort(ui.filtreAudible === "ecoute" ? parTitre : parMaj);
  const vides = {
    a_ecouter: "Rien en attente. Ajoute un titre une fois sa fiche audible.fr vérifiée en français, ou valide une proposition.",
    en_cours: "Aucune écoute en cours.",
    ecoute: "Rien de terminé pour l'instant."
  };
  const journal = achetes.slice().sort((a, b) => String(b.dateAchat || "").localeCompare(String(a.dateAchat || "")));
  return `
    ${enCours.length ? `<section class="section en-cours-haut">
      <div class="section-titre"><h2>En cours d'écoute</h2></div>
      <div class="liste">${enCours.map(carteLivre).join("")}</div>
    </section>` : ""}
    <section class="credits" aria-label="Crédits Audible">
      <div><div class="lbl">Crédits dispo</div><div class="chiffre">${etat.credits.solde || 0}</div></div>
      <div style="display:grid;gap:10px;min-width:0">
        <div class="rangee">
          <button class="btn-sec" data-act="credit" data-d="-1" aria-label="Retirer un crédit">−1</button>
          <button class="btn-sec" data-act="credit" data-d="1" aria-label="Ajouter un crédit">+1</button>
          <span class="doux petit">Ajuste quand ton crédit mensuel tombe.</span>
        </div>
        <div class="stats">
          <span><b>${achetes.length}</b> <span class="doux">dépensés</span></span>
          <span><b>${achetes.filter(l => l.gaspille && !l.rembourse).length}</b> <span class="doux">gaspillés</span></span>
          <span><b>${livresEcoutes}</b> <span class="doux">livres écoutés</span></span>
        </div>
      </div>
    </section>
    <section class="section">
      ${filtresHTML(FILTRES_AUDIBLE, ui.filtreAudible, "filtre-audible", compter)}
      ${ui.filtreAudible === "ecoute" && affiches.length ? `<p class="doux petit compte-cartes">${livresEcoutes} livres répartis en ${pluriel(affiches.length, "série ou titre").replace("série ou titres", "séries ou titres")}</p>` : ""}
      ${listeHTML(affiches, vides[ui.filtreAudible])}
      <div><button class="btn-sec" data-act="ajouter" data-type="audible">+ Ajouter un livre audio</button></div>
    </section>
    <details class="repli section">
      <summary>Journal des crédits</summary>
      <div class="journal">${journal.length ? journal.map(l => `
        <div class="journal-ligne">
          <span class="d">${esc(dateCourte(l.dateAchat))}</span>
          <span class="t">${esc(l.titre)}${l.gaspille ? ` <span class="pastille alerte">${esc(l.raison || "gaspillé")}</span>` : ""}${l.rembourse ? ` <span class="pastille ok">remboursé</span>` : ""}</span>
          <span>${l.gaspille && !l.rembourse ? `<button class="btn-sec" data-act="rembourse" data-id="${esc(l.id)}">Remboursé</button>` : "−1"}</span>
        </div>`).join("") : `<div class="journal-ligne"><span class="t doux">Aucun crédit enregistré.</span></div>`}</div>
    </details>`;
}

function correspond(l, q) {
  if (!q) return true;
  const n = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const t = n(q);
  return n(l.titre).includes(t) || n(l.auteur).includes(t) || (l.tomes || []).some(x => n(x.titre).includes(t));
}


/* ---------- Accueil ---------- */

function vueAccueil() {
  const L = etat.livres;
  const ecouteFini = l => l.support === "audible" && (l.statut === "ecoute" || l.statut === "en_cours");
  const luFini = l => l.support === "papier" && l.statut === "lu";
  const uAudio = unitesFinies(L.filter(ecouteFini));
  const uPapier = unitesFinies(L.filter(luFini));
  const { total, doublons, papierSeul } = lecturesUniques(uAudio, uPapier);
  const ecoutes = uAudio.length, lus = uPapier.length;
  const parGenre = g => uAudio.filter(u => u.genre === g).length + papierSeul.filter(u => u.genre === g).length;
  const genres = [["fantasy", "Fantasy", "var(--accent)"], ["sf", "SF", "#8fc8e8"], ["autre", "Autres", "#b9a58a"]]
    .map(([g, t, c]) => ({ g, t, c, n: parGenre(g) })).filter(x => x.n);
  const pct = n => total ? (n / total * 100) : 0;

  const enCours = L.filter(l => (l.support === "audible" || l.support === "papier") && l.statut === "en_cours");
  const idee = L.filter(l => l.statut === "propose").sort((a, b) => (a.rang ?? 99) - (b.rang ?? 99))[0];
  const aEcouter = L.filter(l => l.support === "audible" && l.statut === "a_ecouter");
  const pile = L.filter(l => l.support === "papier" && l.statut === "a_lire");
  const envies = L.filter(l => l.support === "envie");
  // la pile à lire mène au genre où elle est la plus fournie
  const genrePile = ["fantasy", "sf", "autre"].sort((x, y) => pile.filter(l => genreDe(l) === y).length - pile.filter(l => genreDe(l) === x).length)[0];
  const titres = liste => liste.slice(0, 3).map(l => `<i>${esc(l.titre)}</i>`).join(", ") + (liste.length > 3 ? "…" : "");

  return `
    <section class="accueil-tete">
      <div class="lbl">Lectures terminées</div>
      <div class="accueil-total">${total}</div>
      <p>${ecoutes} écouté${ecoutes > 1 ? "s" : ""} sur Audible · ${lus} lu${lus > 1 ? "s" : ""} en papier${doublons.length ? `<br><span class="doux petit">${doublons.length} à la fois écouté${doublons.length > 1 ? "s" : ""} et lu${doublons.length > 1 ? "s" : ""}, comptés une fois</span>` : ""}</p>
    </section>

    ${typeof repriseAccueilHTML === "function" ? repriseAccueilHTML() : ""}

    <section class="carte accueil-bloc">
      <div class="section-titre"><h2>Par genre</h2><span class="doux petit">tomes compris</span></div>
      <div class="barre-genres" role="img" aria-label="${genres.map(x => x.t + " " + x.n).join(", ")}">
        ${genres.map(x => `<span style="width:${pct(x.n)}%;background:${x.c}"></span>`).join("")}
      </div>
      <div class="legende-genres">
        ${genres.map(x => `<button class="legende" data-act="aller" data-vue="${x.g}"><span class="pastille-couleur" style="background:${x.c}"></span>${x.t}<b>${x.n}</b><span class="doux">${Math.round(pct(x.n))} %</span></button>`).join("")}
      </div>
    </section>

    <section class="carte accueil-bloc">
      <div class="section-titre"><h2>En ce moment</h2><button class="btn-discret" data-act="aller" data-vue="audible">Audible ›</button></div>
      ${enCours.length ? enCours.map(l => `
        <div class="accueil-ligne">
          <span class="accueil-icone" aria-hidden="true">${l.support === "papier" ? "❧" : "▶"}</span>
          <div><b>${esc(l.titre)}</b>${l.support === "papier" ? ` <span class="doux petit">en papier</span>` : ""}${l.auteur ? `<div class="doux petit">${esc(l.auteur)}</div>` : ""}${l.notes ? `<div class="doux petit">${esc(l.notes)}</div>` : ""}</div>
        </div>`).join("") : `<p class="doux">Rien en cours.</p>`}
      <div class="accueil-ligne">
        <span class="accueil-icone" aria-hidden="true">◆</span>
        <div><b>${pluriel(etat.credits.solde || 0, "crédit")} Audible</b> <span class="doux petit">disponible${(etat.credits.solde || 0) > 1 ? "s" : ""}</span></div>
      </div>
    </section>

    ${idee ? `
    <section class="carte accueil-bloc">
      <div class="section-titre"><h2>Prochaine idée</h2><button class="btn-discret" data-act="aller" data-vue="propositions" data-onglet="fantasy">Toutes ›</button></div>
      <div><b class="accueil-idee">${esc(idee.titre)}</b>${idee.auteur ? `<div class="doux petit">${esc(idee.auteur)}${idee.axe ? " · " + esc(idee.axe) : ""}</div>` : ""}</div>
      ${noteSiteHTML(idee)}
    </section>` : ""}

    ${aNoter().length ? `
    <section class="carte accueil-bloc">
      <div class="section-titre"><h2>Tes notes</h2></div>
      <button class="accueil-ligne lien-ligne" data-act="noter-rapide">
        <span class="accueil-nb">${aNoter().length}</span>
        <div><b>lectures sans note</b><div class="doux petit">Note-les une par une en quelques secondes : Claude s'en sert pour mieux te conseiller.</div></div>
      </button>
    </section>` : ""}

    <section class="carte accueil-bloc">
      <div class="section-titre"><h2>Ce qui t'attend</h2></div>
      <button class="accueil-ligne lien-ligne" data-act="aller" data-vue="audible" data-filtre="a_ecouter">
        <span class="accueil-nb">${aEcouter.length}</span>
        <div><b>à écouter</b>${aEcouter.length ? `<div class="doux petit">${titres(aEcouter)}</div>` : ""}</div>
      </button>
      <button class="accueil-ligne lien-ligne" data-act="aller" data-vue="${genrePile}" data-genre-filtre="avenir">
        <span class="accueil-nb">${pile.length}</span>
        <div><b>dans ta pile à lire</b>${pile.length ? `<div class="doux petit">${titres(pile)}</div>` : ""}</div>
      </button>
      <button class="accueil-ligne lien-ligne" data-act="aller" data-vue="envies">
        <span class="accueil-nb">${envies.length}</span>
        <div><b>envie${envies.length > 1 ? "s" : ""} notée${envies.length > 1 ? "s" : ""}</b>${envies.length ? `<div class="doux petit">${titres(envies)}</div>` : `<div class="doux petit">Note les livres qu'on te conseille.</div>`}</div>
      </button>
    </section>`;
}

function voirFiche(l) {
  if (!l) return;
  ui.filtreGenre = "tout";
  ui.affichageGenre = "liste";
  ouverts.add(l.id);
  allerA(genreDe(l));
  ui.recherche = l.titre; rendre();
}

/* ---------- Aperçu d'une tranche de l'étagère ---------- */
function apercuTranche(l, i) {
  if (!l) return;
  const tomes = Array.isArray(l.tomes) ? l.tomes : [];
  const serie = tomes.length > 1;
  const t = tomes[i];
  const titreSerie = String(l.titre).replace(/\s*\((série|papier|French Edition)\)/gi, "");
  ouvrirFenetre(`
    <button class="btn-discret fermer-coin" data-fen-act="fermer" aria-label="Fermer">✕</button>
    <div class="apercu">
      ${couvertureHTML(l)}
      <div>
        ${serie ? `<div class="apercu-serie">${esc(titreSerie)} · tome ${i + 1}/${Math.max(tomes.length, Number(l.tomesSerie) || 0)}</div>` : ""}
        <h2 class="apercu-titre">${esc(serie && t ? t.titre : titreSerie)}</h2>
        <div class="doux">${esc(l.auteur || "")}</div>
        <div class="doux petit">${l.support === "audible" ? "Audio" : "Papier"}${t && !t.ecoute ? " · pas encore " + (l.support === "papier" ? "lu" : "écouté") : ""}${l.note ? ` · <span class="etoiles-mini">${"★".repeat(l.note)}<span>${"★".repeat(5 - l.note)}</span></span>` : ""}</div>
      </div>
    </div>
    ${l.resume ? `<p class="resume nr-resume">${esc(l.resume)}</p>` : ""}
    ${l.avis ? `<p class="mon-avis">« ${esc(l.avis)} »</p>` : ""}
    <div class="actions">
      ${nomAuteur(l) ? `<button class="btn-sec" data-fen-act="auteur" data-nom="${esc(nomAuteur(l))}">Fiche auteur</button>` : ""}
      <button class="btn" data-fen-act="voir-fiche" data-id="${esc(l.id)}">Voir la fiche</button>
    </div>`, dlg => {
    dlg.onclick = ev => {
      const el = ev.target.closest("[data-fen-act]");
      if (!el) return;
      fermerFenetre();
      if (el.dataset.fenAct === "voir-fiche") voirFiche(l);
      if (el.dataset.fenAct === "auteur") ficheAuteur(el.dataset.nom);
    };
    chargerCouvertures(dlg);
  });
}

/* ---------- Fiche auteur ---------- */
const CLE_AUTEURS = "maBibliothequeAuteurs";   // autres livres trouvés en ligne, gardés 30 jours

function ficheAuteur(cle) {
  const livres = etat.livres.filter(l => nomAuteur(l) === cle && l.statut !== "refuse");
  if (!livres.length) return;
  const nomComplet = String(livres.find(l => !/ et /.test(l.auteur || ""))?.auteur || livres[0].auteur).split(/,|&/)[0].trim();
  const miens = livres.filter(l => !["propose", "refuse"].includes(l.statut) && l.support !== "envie");
  const volumes = miens.reduce((n, l) => n + Math.max((l.tomes || []).length, 1), 0);
  const notes = miens.map(l => l.note).filter(Boolean);
  const moyenne = notes.length ? notes.reduce((a, b) => a + b, 0) / notes.length : 0;
  const manques = miens.filter(l => (Number(l.tomesSerie) || 0) > (l.tomes || []).length);
  const idees = livres.filter(l => l.statut === "propose" || l.support === "envie");
  const genre = genreDe(miens[0] || livres[0]);
  const initiales = nomComplet.split(/[\s-]+/).filter(m => /^[A-ZÀ-Ý]/.test(m)).map(m => m[0]).slice(-2).join("");

  // Un même livre en papier et en audio ne fait qu'une tuile
  const regrouper = liste => {
    const g = new Map();
    for (const l of liste) {
      const k = cleTitre(l.titre);
      if (!g.has(k)) g.set(k, []);
      g.get(k).push(l);
    }
    return [...g.values()].sort((a, b) => (Math.max(...b.map(x => x.note || 0)) - Math.max(...a.map(x => x.note || 0))) || parTitre(a[0], b[0]));
  };
  const tuile = groupe => {
    const l = groupe.find(x => urlCouverture(x)) || groupe[0];
    const note = Math.max(...groupe.map(x => x.note || 0));
    const supports = [...new Set(groupe.map(x => x.support === "audible" ? "Audio" : x.support === "papier" ? "Papier" : "Envie"))].join(" + ");
    const nbTomes = Math.max(...groupe.map(x => (x.tomes || []).length));
    const etat_ = groupe.some(x => x.statut === "en_cours") ? "en cours" : groupe.every(x => ["a_lire", "a_ecouter", "propose"].includes(x.statut) || x.support === "envie") ? "à venir" : "";
    const titre = String(l.titre).replace(/\s*\((série|papier|French Edition)\)/gi, "");
    return `
      <button class="tuile" data-fen-act="voir-fiche" data-id="${esc(l.id)}">
        ${couvertureHTML(l)}
        ${etat_ ? `<span class="tuile-ruban">${etat_}</span>` : ""}
        <b>${esc(titre)}</b>
        <span class="tuile-info">${supports}${nbTomes > 1 ? ` · ${nbTomes} t.` : ""}</span>
        ${note ? `<span class="etoiles-mini" aria-label="${note} sur 5">${"★".repeat(note)}<span>${"★".repeat(5 - note)}</span></span>` : ""}
      </button>`;
  };
  const favori = moyenne >= 4.5 && notes.length >= 2;
  ouvrirFenetre(`
    <button class="btn-discret fermer-coin" data-fen-act="fermer" aria-label="Fermer">✕</button>
    <header class="auteur-entete">
      <div class="monogramme" aria-hidden="true"><span>${esc(initiales)}</span></div>
      <h2 class="auteur-nom">${esc(nomComplet)}</h2>
      ${favori ? `<div class="auteur-favori">❦ Un de tes auteurs de cœur ❦</div>` : ""}
      <p class="auteur-ligne">
        <span><b>${miens.length}</b> ${miens.length > 1 ? "séries ou titres" : "série ou titre"}</span>
        <span><b>${volumes}</b> volume${volumes > 1 ? "s" : ""}</span>${moyenne ? `
        <span class="auteur-moyenne"><b>★ ${moyenne.toFixed(1).replace(".", ",")}</b> ta moyenne</span>` : ""}
      </p>
    </header>
    ${manques.length ? `<p class="auteur-manque">❧ Il te manque ${manques.map(l => `${l.tomesSerie - l.tomes.length} tome${l.tomesSerie - l.tomes.length > 1 ? "s" : ""} de <i>${esc(l.titre)}</i>`).join(", ")}.</p>` : ""}
    <h3 class="auteur-sous"><span>Dans ta bibliothèque</span></h3>
    <div class="tuiles">${regrouper(miens).map(tuile).join("")}</div>
    ${idees.length ? `<h3 class="auteur-sous"><span>Dans tes idées</span></h3><div class="tuiles">${regrouper(idees).map(tuile).join("")}</div>` : ""}
    <h3 class="auteur-sous"><span>Ses autres livres en français</span></h3>
    <div id="auteur-autres" class="doux petit">Recherche…</div>`, dlg => {
    dlg.classList.add("fenetre-auteur");
    dlg.style.setProperty("--fond-fenetre", `url("img/${genre === "autre" ? "autres" : genre}.jpg")`);
    dlg.onclick = ev => {
      const el = ev.target.closest("[data-fen-act]");
      if (!el) return;
      fermerFenetre();
      if (el.dataset.fenAct === "voir-fiche") voirFiche(livre(el.dataset.id));
    };
    chargerCouvertures(dlg);
    autresLivresAuteur(nomComplet, cle, livres).then(html => { const z = dlg.querySelector("#auteur-autres"); if (z) z.innerHTML = html; })
      .catch(() => { const z = dlg.querySelector("#auteur-autres"); if (z) z.textContent = "Les sites de livres ne répondent pas pour l'instant (trop de recherches d'un coup). Réessaie dans une heure."; });
  });
}

// Autres livres de l'auteur en français (Google Books), sans ceux déjà dans la bibliothèque
async function autresLivresAuteur(nomComplet, cle, livres) {
  let cache = {};
  try { cache = JSON.parse(localStorage.getItem(CLE_AUTEURS)) || {}; } catch { /* rien */ }
  let trouves = cache[cle] && Date.now() - cache[cle].d < 30 * 864e5 ? cache[cle].l : null;
  if (!trouves) {
    const vus = new Set();
    trouves = [];
    const ajouter = (t, a, i) => {
      const k = sansAccents(t).replace(/[^a-z0-9]/g, "");
      if (!k || vus.has(k)) return;
      vus.add(k);
      trouves.push({ t, a, i });
    };
    try {
      const j = await rechercheGoogle(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(`inauthor:"${nomComplet}"`)}&langRestrict=fr&maxResults=40&printType=books&fields=items(volumeInfo(title,authors,language,publishedDate,imageLinks))`);
      for (const it of j.items || []) {
        const v = it.volumeInfo || {};
        if (v.language !== "fr" || !v.title || !(v.authors || []).some(a => sansAccents(a).includes(sansAccents(cle)))) continue;
        ajouter(v.title, String(v.publishedDate || "").slice(0, 4), v.imageLinks ? (v.imageLinks.thumbnail || "").replace(/^http:/, "https:").replace("&edge=curl", "") : "");
      }
    } catch {
      // Google Books indisponible : Open Library, éditions françaises
      const r = await fetch(`https://openlibrary.org/search.json?author=${encodeURIComponent(nomComplet)}&language=fre&limit=40&fields=title,first_publish_year,cover_i,author_name`);
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      for (const d of j.docs || []) {
        if (!(d.author_name || []).some(a => sansAccents(a).includes(sansAccents(cle)))) continue;
        ajouter(d.title, d.first_publish_year ? String(d.first_publish_year) : "", d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : "");
      }
    }
    cache[cle] = { d: Date.now(), l: trouves };
    try { localStorage.setItem(CLE_AUTEURS, JSON.stringify(cache)); } catch { /* rien */ }
  }
  const dejaLa = t => livres.some(l => titreCorrespond(l.titre, t) || (l.tomes || []).some(x => titreCorrespond(x.titre, t)));
  const autres = trouves.filter(x => !dejaLa(x.t)).slice(0, 12);
  if (!autres.length) return "Rien trouvé de plus en français.";
  return `<div class="tuiles">${autres.map(x => `
      <div class="tuile tuile-autre">
        <span class="couv${x.i ? "" : " couv-ko"}">${x.i ? `<img src="${esc(x.i)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.classList.add('couv-ko');this.remove()">` : ""}${couvertureMaisonHTML({ id: x.t, titre: x.t, auteur: "" })}</span>
        <b>${esc(x.t)}</b>${x.a ? `<span class="tuile-info">${esc(x.a)}</span>` : ""}</div>`).join("")}</div>
    <p class="doux petit">Trouvés en ligne (Google Books ou Open Library) : des recueils ou rééditions peuvent s'y glisser. Pour en garder un, ajoute-le dans Envies.</p>`;
}

/* ---------- Notation rapide : une lecture à la fois ---------- */
const aNoter = () => etat.livres.filter(l => (l.statut === "lu" || l.statut === "ecoute") && !l.note).sort(parAuteur);

function noterRapide() {
  const passes = new Set();
  let notes = 0;
  const suivant = () => {
    const reste = aNoter().filter(l => !passes.has(l.id));
    const l = reste[0];
    if (!l) {
      ouvrirFenetre(`<h2>Terminé</h2><p>${notes ? `${pluriel(notes, "lecture")} notée${notes > 1 ? "s" : ""}. ` : ""}${passes.size ? `${pluriel(passes.size, "lecture")} passée${passes.size > 1 ? "s" : ""}, tu pourras y revenir.` : "Toutes tes lectures ont une note."}</p>
        <div class="actions"><button class="btn" id="nr-fin">Fermer</button></div>`, dlg => dlg.querySelector("#nr-fin").addEventListener("click", fermerFenetre));
      return;
    }
    const sup = l.support === "papier" ? "Papier" : "Audio";
    ouvrirFenetre(`
      <div class="nr-tete"><span class="doux petit">${pluriel(reste.length, "lecture")} sans note${notes ? ` · ${notes} notée${notes > 1 ? "s" : ""}` : ""}</span>
        <button class="btn-discret" id="nr-fermer" aria-label="Fermer">✕</button></div>
      <div>
        <h2 class="nr-titre">${esc(l.titre)}</h2>
        <div class="doux">${esc(l.auteur || "")}${l.auteur ? " · " : ""}${sup}${(l.tomes || []).length > 1 ? ` · ${pluriel(l.tomes.length, "tome")}` : ""}</div>
      </div>
      ${l.resume ? `<p class="resume nr-resume">${esc(l.resume)}</p>` : ""}
      <div class="nr-etoiles" role="group" aria-label="Ta note">
        ${[1, 2, 3, 4, 5].map(n => `<button data-n="${n}" aria-label="${n} sur 5">★</button>`).join("")}
      </div>
      <div class="nr-legende doux petit"><span>bof</span><span>coup de cœur</span></div>
      <div class="actions"><button class="btn-sec" id="nr-passer">Passer</button></div>`, dlg => {
      dlg.querySelector("#nr-fermer").addEventListener("click", fermerFenetre);
      dlg.querySelector("#nr-passer").addEventListener("click", () => { passes.add(l.id); suivant(); });
      const etoiles = [...dlg.querySelectorAll(".nr-etoiles button")];
      etoiles.forEach(b => b.addEventListener("click", () => {
        const n = +b.dataset.n;
        etoiles.forEach(e => e.classList.toggle("on", +e.dataset.n <= n));
        notes++;
        setTimeout(() => { modifier(l.id, { note: n }); suivant(); }, 250);
      }));
    });
  };
  suivant();
}

function vueEnvies() {
  const envies = etat.livres.filter(l => l.support === "envie").sort(parMaj);
  return `
    <p class="intro">Ce que tu veux lire ou écouter un jour, et les livres qu'on t'a conseillés. Claude s'en sert pour ses propositions.</p>
    ${listeHTML(envies, "Aucune envie notée. Ajoute le prochain livre qu'on te recommande, avec le nom de la personne.")}
    <div class="rangee"><button class="btn" data-act="ajouter" data-type="envie">+ Noter une envie</button><button class="btn-sec" data-act="scanner">Scanner un livre</button></div>`;
}

// Séries dont il manque des tomes (le total de la série est connu et dépasse les tomes listés)
function seriesACompleter() {
  return etat.livres.filter(l => (l.support === "papier" || l.support === "audible")
    && !["propose", "refuse", "archive"].includes(l.statut)
    && (Number(l.tomesSerie) || 0) > (Array.isArray(l.tomes) ? l.tomes.length : 0))
    .sort((a, b) => parAuteur(a, b));
}

function carteSerieHTML(l) {
  const n = (l.tomes || []).length, total = Number(l.tomesSerie);
  const manquants = Array.isArray(l.tomesManquants) && l.tomesManquants.length ? l.tomesManquants : null;
  const support = l.support === "papier" ? "Papier" : "Audio";
  return `
    <article class="livre serie-a-completer">
      <div class="serie-tete">${couvertureHTML(l)}<div><span class="livre-titre">${esc(l.titre)}</span>${l.auteur ? `<span class="livre-meta">${esc(l.auteur)}</span>` : ""}</div></div>
      <div class="rangee"><span class="pastille support">${support}</span><span class="pastille accent">${n}/${pluriel(total, "tome")}</span></div>
      <div class="progression" role="img" aria-label="${n} tomes sur ${total}"><span style="width:${Math.round(n / total * 100)}%"></span></div>
      <p class="livre-notes">${manquants
        ? `Il te manque : ${manquants.map(t => `<i>${esc(t)}</i>`).join(", ")}.`
        : `Il te manque ${total - n === 1 ? "le tome " + total : "les tomes " + (n + 1) + (total - n === 2 ? " et " : " à ") + total}.`}</p>
      <div class="rangee">
        <button class="btn" data-act="tome-acquis" data-id="${esc(l.id)}">J'ai ${manquants ? "« " + esc(manquants[0]) + " »" : "le tome " + (n + 1)}</button>
        <button class="btn-discret" data-act="voir-fiche" data-id="${esc(l.id)}">Voir la fiche</button>
      </div>
    </article>`;
}

const ONGLETS_IDEES = [["envies", "Mes envies"], ["fantasy", "Fantasy"], ["sf", "SF"], ["classiques", "Grands classiques"], ["series", "Compléter une série"]];
const NB_CLASSIQUES = 5;   // les suivants attendent en réserve et prennent la place de ceux qui partent
const ongletIdee = l => l.classique ? "classiques" : l.genre === "sf" ? "sf" : "fantasy";
const INTROS_IDEES = {
  fantasy: "Les idées de Claude en fantasy, classées. La langue française se confirme sur la fiche audible.fr avant de valider.",
  sf: "Les idées de Claude en science-fiction, classées. La langue française se confirme sur la fiche audible.fr avant de valider.",
  classiques: "Cinq livres à lire une fois dans sa vie, choisis pour toi parmi les classiques que tu n'as pas encore lus. Tous existent en livre audio français.",
};

function vuePropositions() {
  if (!ONGLETS_IDEES.some(([k]) => k === ui.ongletIdees)) ui.ongletIdees = "envies";
  const props = etat.livres.filter(l => l.statut === "propose").sort((a, b) => (a.rang ?? 99) - (b.rang ?? 99));
  const refusees = etat.livres.filter(l => l.statut === "refuse").sort(parMaj);
  const series = seriesACompleter();
  const classiques = props.filter(l => ongletIdee(l) === "classiques");
  const reserve = classiques.slice(NB_CLASSIQUES);
  const nbEnvies = etat.livres.filter(l => l.support === "envie").length;
  const compter = k => k === "envies" ? nbEnvies : k === "series" ? series.length : k === "classiques" ? Math.min(classiques.length, NB_CLASSIQUES) : props.filter(l => ongletIdee(l) === k).length;
  const onglets = filtresHTML(ONGLETS_IDEES, ui.ongletIdees, "onglet-idees", compter);
  if (ui.ongletIdees === "envies") return onglets + vueEnvies();
  if (ui.ongletIdees === "series") return `
    ${onglets}
    <p class="intro">Les séries que tu as commencées et dont il te manque des tomes. Le total n'est indiqué que pour les séries dont Claude est sûr ; tu peux le renseigner toi-même dans « Modifier ».</p>
    ${series.length ? `<div class="liste">${series.map(carteSerieHTML).join("")}</div>` : `<div class="vide">Aucune série incomplète repérée.</div>`}`;
  const ici = ui.ongletIdees === "classiques" ? classiques.slice(0, NB_CLASSIQUES) : props.filter(l => ongletIdee(l) === ui.ongletIdees);
  const ecartees = refusees.filter(l => ongletIdee(l) === ui.ongletIdees);
  return `
    ${onglets}
    <p class="intro">${INTROS_IDEES[ui.ongletIdees]}</p>
    ${listeHTML(ici, "Aucune idée ici pour l'instant. Demande à Claude : il en ajoutera.")}
    ${ui.ongletIdees === "classiques" ? `<p class="doux petit">${reserve.length ? `${reserve.length} classique${reserve.length > 1 ? "s" : ""} en réserve : si tu en écartes un, l'ajoutes à écouter ou l'as déjà lu, le suivant prend sa place.` : "La réserve est vide : demande à Claude d'autres classiques."}</p>` : ""}
    ${ecartees.length ? `
      <details class="repli section">
        <summary>Écartées (${ecartees.length})</summary>
        <div class="liste">${ecartees.map(carteLivre).join("")}</div>
      </details>` : ""}`;
}

// Nom de famille du premier auteur, pour ranger par auteur (« J. R. R. Tolkien » → Tolkien, « David et Leigh Eddings » → Eddings)
const PARTICULES = ["de", "du", "des", "le", "la", "van", "von", "l'", "d'"];
function nomAuteur(l) {
  let a = String(l.auteur || "").split(/,|&/)[0].trim();
  if (!a || /^(divers|collectif|auteurs divers)$/i.test(a)) return "";
  if (/\set\s/.test(a)) a = a.split(/\set\s/).pop();
  const mots = a.split(/\s+/);
  let i = mots.length - 1;
  while (i > 0 && PARTICULES.includes(mots[i - 1].toLowerCase())) i--;
  return mots.slice(i).join(" ");
}
const sansParticule = nom => nom.replace(/^((de|du|des|le|la|van|von)\s+|[ld]')/i, "");
function parAuteur(a, b) {
  const na = nomAuteur(a), nb = nomAuteur(b);
  if (!na !== !nb) return na ? -1 : 1;   // « Divers » et sans auteur à la fin
  return sansParticule(na).localeCompare(sansParticule(nb), "fr", { sensitivity: "base" })
    || String(a.auteur || "").localeCompare(String(b.auteur || ""), "fr", { sensitivity: "base" })
    || parTitre(a, b);
}
function livresGenre(genre) {
  return etat.livres.filter(l => genreDe(l) === genre && categorieGenre(l)
    && (ui.filtreGenre === "tout" || categorieGenre(l) === ui.filtreGenre) && correspond(l, ui.recherche))
    .sort(ui.triGenre === "titre" ? parTitre : parAuteur);
}
// Liste d'un genre : avec un intertitre par auteur quand on range par auteur
function listeGenreHTML(livres, messageVide) {
  if (ui.affichageGenre === "etagere") return etagereHTML(livres, messageVide);
  if (livres.length > 12 && !ui.recherche) return listeReplieeHTML(livres);
  if (!livres.length || ui.triGenre === "titre") return listeHTML(livres, messageVide);
  let html = "", courant = null;
  for (const l of livres) {
    const nom = nomAuteur(l) ? (String(l.auteur).split(/,|&/)[0].trim()) : "Auteurs divers";
    const cle = nomAuteur(l) || "~";
    if (cle !== courant) {
      html += cle === "~" ? `<h3 class="intertitre-auteur">${esc(nom)}</h3>`
        : `<h3 class="intertitre-auteur"><button data-act="fiche-auteur" data-nom="${esc(cle)}" aria-label="Fiche de l'auteur ${esc(nom)}">${esc(nom)}</button></h3>`;
      courant = cle;
    }
    html += carteLivre(l);
  }
  return `<div class="liste">${html}</div>`;
}
// Longue liste : un rayon replié par auteur (ou par lettre), avec un accès direct par lettre
const lettreDe = t => { const c = String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/^[^a-z0-9]+/i, "")[0] || "#"; return /[a-z]/i.test(c) ? c.toUpperCase() : "#"; };
function listeReplieeHTML(livres) {
  const parTitres = ui.triGenre === "titre";
  const groupes = new Map();
  for (const l of livres) {
    const cle = parTitres ? lettreDe(l.titre) : nomAuteur(l) || "~";
    if (!groupes.has(cle)) groupes.set(cle, {
      cle, livres: [],
      nom: parTitres ? cle : cle === "~" ? "Auteurs divers" : String(l.auteur).split(/,|&/)[0].trim(),
      lettre: parTitres ? cle : cle === "~" ? "#" : lettreDe(sansParticule(cle))
    });
    groupes.get(cle).livres.push(l);
  }
  const liste = [...groupes.values()];
  const lettres = [...new Set(liste.map(g => g.lettre))];
  const vues = new Set();
  return `
    <div class="lettres" role="group" aria-label="Aller à une lettre">${lettres.map(x => `<button data-act="lettre" data-l="${esc(x)}">${esc(x)}</button>`).join("")}</div>
    <div class="groupes">${liste.map(g => {
      const id = "groupe-" + ui.vue + "-" + g.cle, ouvert = ouverts.has(id), premiere = !vues.has(g.lettre);
      vues.add(g.lettre);
      return `<section class="groupe"${premiere ? ` data-lettre="${esc(g.lettre)}"` : ""}>
        <button class="groupe-tete" data-act="ouvrir" data-id="${esc(id)}" aria-expanded="${ouvert}"><b>${esc(g.nom)}</b><span class="doux petit">${pluriel(g.livres.length, "fiche")}</span><span class="chevron" aria-hidden="true">▶</span></button>
        ${ouvert ? `${parTitres || g.cle === "~" ? "" : `<button class="btn-discret" data-act="fiche-auteur" data-nom="${esc(g.cle)}">Fiche de l'auteur ›</button>`}<div class="liste">${g.livres.map(carteLivre).join("")}</div>` : ""}
      </section>`;
    }).join("")}</div>`;
}
const messageVideGenre = total => ui.recherche ? "Aucun livre ne correspond à ta recherche."
  : total ? "Rien dans ce filtre." : "Aucun livre rangé dans ce genre pour l'instant. Ajoute-en un, ou choisis le genre d'un livre avec « Modifier ».";

function vueGenre(genre) {
  const livres = etat.livres.filter(l => genreDe(l) === genre && categorieGenre(l));
  const ecoutes = totalFinis(livres.filter(l => l.support === "audible" && (l.statut === "ecoute" || l.statut === "en_cours")));
  const lus = totalFinis(livres.filter(l => l.support === "papier" && l.statut === "lu"));
  const avenir = livres.filter(l => categorieGenre(l) === "avenir").length;
  // les filtres comptent des livres (tomes compris), comme l'en-tête
  const compter = f => ({ tout: ecoutes + lus + avenir, audio: ecoutes, papier: lus, avenir })[f] || 0;
  const affiches = livresGenre(genre);
  const n = f => compter(f);
  return `
    <section class="genre-tete">
      <h2>${GENRES[genre]}</h2>
      <p>${ecoutes} livre${ecoutes > 1 ? "s" : ""} écouté${ecoutes > 1 ? "s" : ""} · ${lus} lu${lus > 1 ? "s" : ""} en papier · ${n("avenir")} à venir</p>
    </section>
    <section class="section">
      ${filtresHTML(FILTRES_GENRE, ui.filtreGenre, "filtre-genre", compter)}
      <input class="recherche" id="recherche-genre" type="search" placeholder="Chercher un titre ou un auteur" value="${esc(ui.recherche)}" aria-label="Chercher dans ${GENRES[genre]}" autocomplete="off">
      <div class="tri" role="group" aria-label="Affichage">Afficher en
        <button class="btn-discret" data-act="affichage-genre" data-a="liste" aria-pressed="${ui.affichageGenre !== "etagere"}">liste</button>
        <button class="btn-discret" data-act="affichage-genre" data-a="etagere" aria-pressed="${ui.affichageGenre === "etagere"}">étagère</button>
      </div>
      <div class="tri" role="group" aria-label="Ranger par">Ranger par
        <button class="btn-discret" data-act="tri-genre" data-t="auteur" aria-pressed="${ui.triGenre !== "titre"}">auteur</button>
        <button class="btn-discret" data-act="tri-genre" data-t="titre" aria-pressed="${ui.triGenre === "titre"}">titre</button>
      </div>
      <div id="liste-genre">${listeGenreHTML(affiches, messageVideGenre(livres.length))}</div>
      <div class="rangee">
        <button class="btn" data-act="scanner">Scanner un livre</button>
        <button class="btn-sec" data-act="ajouter" data-type="papier">+ Livre papier</button>
        <button class="btn-sec" data-act="ajouter" data-type="audible">+ Livre audio</button>
      </div>
    </section>`;
}

function vueReglages() {
  const nb = s => etat.livres.filter(l => l.support === s).length;
  return `
    ${typeof carteSynchroHTML === "function" ? carteSynchroHTML() : ""}
    <section class="carte">
      <h2>Sauvegarde</h2>
      <p class="doux">${pluriel(nb("audible"), "livre")} audio, ${pluriel(nb("papier"), "livre")} papier, ${pluriel(nb("envie"), "envie")}.</p>
      <div class="rangee">
        <button class="btn-sec" data-act="exporter">Télécharger une sauvegarde</button>
        <label class="btn-sec" for="import-fichier" style="display:inline-flex;align-items:center">Restaurer un fichier</label>
        <input id="import-fichier" type="file" accept="application/json,.json" hidden>
      </div>
    </section>
    <section class="carte">
      <h2>À propos</h2>
      <p class="doux">Version installée : ${VERSION_APPLI} · publiée : <span id="num-version">…</span>. Code : <a href="https://github.com/Leveilleur-bit/Bibliotheque" target="_blank" rel="noopener">Leveilleur-bit/Bibliotheque</a>.</p>
    </section>`;
}

function rendre() {
  const vue = $("#vue");
  const vues = { accueil: vueAccueil, audible: vueAudible, fantasy: () => vueGenre("fantasy"), sf: () => vueGenre("sf"), autre: () => vueGenre("autre"), envies: vueEnvies, propositions: vuePropositions, ecrits: vueEcrits, reglages: vueReglages };
  vue.innerHTML = (vues[ui.vue] || vueAccueil)();
  chargerCouvertures(vue);
  const genre = ["fantasy", "sf", "autre"].includes(ui.vue) ? ui.vue : null;
  // Fond d'ambiance : chaque onglet a le sien
  document.body.dataset.fond = genre || { accueil: "accueil", envies: "envies", propositions: ui.ongletIdees === "envies" ? "envies" : "idees", ecrits: "ecrits", reglages: "reglages" }[ui.vue] || "audible";
  vue.classList.add("sur-image");
  $("#titre-vue").textContent = ui.vue === "audible" ? "Audible" : TITRES_VUES[ui.vue];
  document.querySelectorAll(".barre button").forEach(b => b.setAttribute("aria-current", b.dataset.vue === ui.vue ? "page" : "false"));
  $("#btn-reglages").setAttribute("aria-pressed", String(ui.vue === "reglages"));
  if (ui.vue === "reglages") {
    if (typeof brancherSynchro === "function") brancherSynchro(vue);
    fetch("version.json", { cache: "no-store" }).then(r => r.json()).then(v => { const s = $("#num-version"); if (s) s.textContent = v.version + " (" + v.date + ")"; }).catch(() => {});
  }
}
function rendreReglages() { if (ui.vue === "reglages") rendre(); }

function allerA(vue) {
  if (vue === "envies") { ui.ongletIdees = "envies"; vue = "propositions"; }   // les envies vivent dans l'onglet des idées
  if (ui.vue !== vue) ui.recherche = "";
  ui.vue = vue;
  suppressionEnAttente = null;
  sauverUI();
  rendre();
  window.scrollTo(0, 0);
}

/* ---------- Fenêtres ---------- */

function ouvrirFenetre(html, init) {
  const dlg = $("#fenetre");
  dlg.className = "fenetre";
  dlg.style.removeProperty("--fond-fenetre");
  dlg.innerHTML = `<div class="fenetre-int">${html}</div>`;
  if (init) init(dlg);
  if (!dlg.open) dlg.showModal();
}
function fermerFenetre() { const dlg = $("#fenetre"); if (dlg.open) dlg.close(); }

function formulaireLivre({ type, l }) {
  const edition = !!l;
  const support = edition ? l.support : type;
  const titres = { audible: "Livre audio", papier: "Livre papier", envie: "Envie de lecture" };
  const statutChamp = support === "audible" ? `
      <div class="champ"><label class="lbl" for="f-statut">Où le ranger</label>
        <select id="f-statut">${[["a_ecouter", "À écouter"], ["en_cours", "En cours"], ["ecoute", "Écouté"], ["propose", "Proposition"], ["refuse", "Écartée"], ["archive", "Archivé"]].map(([v, t]) => `<option value="${v}"${(edition ? l.statut : "a_ecouter") === v ? " selected" : ""}>${t}</option>`).join("")}</select></div>`
    : support === "papier" ? `
      <div class="champ"><label class="lbl" for="f-statut">Où le ranger</label>
        <select id="f-statut"><option value="lu"${!edition || l.statut === "lu" ? " selected" : ""}>Lu</option><option value="en_cours"${edition && l.statut === "en_cours" ? " selected" : ""}>En cours de lecture</option><option value="a_lire"${edition && l.statut === "a_lire" ? " selected" : ""}>À lire (je l'ai, pas encore lu)</option></select></div>` : "";
  const v = k => esc(edition ? l[k] || "" : "");
  const genreDefaut = edition ? genreDe(l) : (ui.vue === "sf" || ui.vue === "autre" ? ui.vue : "fantasy");
  ouvrirFenetre(`
    <h2>${edition ? "Modifier" : "Ajouter"} : ${titres[support]}</h2>
    <form id="f-livre" novalidate style="display:grid;gap:12px">
      <div class="champ"><label class="lbl" for="f-titre">Titre${support === "audible" ? " (tel qu'affiché sur audible.fr)" : ""}</label><input id="f-titre" value="${v("titre")}" required autocomplete="off"></div>
      <div class="champ"><label class="lbl" for="f-auteur">Auteur</label><input id="f-auteur" value="${v("auteur")}" autocomplete="off"></div>
      <div class="champ"><label class="lbl" for="f-genre">Genre</label>
        <select id="f-genre">${Object.entries(GENRES).map(([k, t]) => `<option value="${k}"${genreDefaut === k ? " selected" : ""}>${t}</option>`).join("")}</select></div>
      ${support === "audible" ? `
        <div class="champ"><label class="lbl" for="f-narr">Lu par</label><input id="f-narr" value="${v("narrateur")}" autocomplete="off"></div>
        <div class="champ"><label class="lbl" for="f-lien">Lien de la fiche audible.fr</label><input id="f-lien" inputmode="url" value="${v("lien")}" placeholder="https://www.audible.fr/pd/…" autocomplete="off"></div>` : ""}
      ${support === "envie" ? `
        <div class="champ"><label class="lbl" for="f-conseil">Conseillé par</label><input id="f-conseil" value="${v("conseillePar")}" placeholder="Un ami, un collègue, une vidéo…" autocomplete="off"></div>
        <div class="champ"><label class="lbl" for="f-format">Comment le lire</label>
          <select id="f-format">${Object.entries(FORMATS_ENVIE).map(([k, t]) => `<option value="${k}"${(edition ? l.formatVoulu || "indifferent" : "indifferent") === k ? " selected" : ""}>${t}</option>`).join("")}</select></div>` : ""}
      ${statutChamp}
      <div class="champ"><label class="lbl" for="f-couv">Couverture (lien d'une image, si celle trouvée est fausse)</label><input id="f-couv" inputmode="url" value="${v("couverture")}" placeholder="https://…" autocomplete="off"></div>
      ${support !== "envie" ? `<div class="champ"><label class="lbl" for="f-avis">Mon avis, en une phrase (ce que tu as aimé ou pas)</label><textarea id="f-avis" rows="2" placeholder="Ex. : personnages géniaux, mais le tome 3 traîne en longueur">${v("avis")}</textarea></div>` : ""}
      <div class="champ"><label class="lbl" for="f-resume">Résumé (affiché en ouvrant la fiche)</label><textarea id="f-resume">${v("resume")}</textarea></div>
      <div class="champ"><label class="lbl" for="f-serie">Nombre de tomes de la série (vide si livre seul)</label><input id="f-serie" type="number" min="1" inputmode="numeric" value="${v("tomesSerie")}"></div>
      <div class="champ"><label class="lbl" for="f-notes">Notes</label><textarea id="f-notes">${v("notes")}</textarea></div>
      ${support === "audible" ? `
        <label class="case" for="f-verif"><input type="checkbox" id="f-verif"${edition && l.verifieFR ? " checked" : ""}><span>J'ai ouvert la fiche sur audible.fr : <strong>langue = Français</strong> et le narrateur est francophone.</span></label>` : ""}
      <p class="erreur" id="f-erreur" hidden></p>
      <div class="actions">
        <button type="button" class="btn-discret" id="f-annuler">Annuler</button>
        <button type="submit" class="btn">${edition ? "Enregistrer" : "Ajouter"}</button>
      </div>
    </form>`, dlg => {
    dlg.querySelector("#f-annuler").addEventListener("click", fermerFenetre);
    dlg.querySelector("#f-livre").addEventListener("submit", ev => {
      ev.preventDefault();
      const val = id => { const el = dlg.querySelector(id); return el ? el.value.trim() : ""; };
      const erreur = msg => { const e = dlg.querySelector("#f-erreur"); e.textContent = msg; e.hidden = false; };
      const titre = val("#f-titre");
      if (!titre) return erreur("Indique le titre.");
      const champs = { titre, auteur: val("#f-auteur"), notes: val("#f-notes"), resume: val("#f-resume"), avis: val("#f-avis"), couverture: val("#f-couv"), tomesSerie: parseInt(val("#f-serie"), 10) || null };
      const g = val("#f-genre");
      champs.genre = g === "autre" ? "" : g;
      if (support === "audible") {
        const verif = dlg.querySelector("#f-verif").checked;
        Object.assign(champs, { narrateur: val("#f-narr"), lien: val("#f-lien"), statut: val("#f-statut") });
        if (champs.lien && !estLienAudibleFr(champs.lien)) return erreur("Le lien doit être une fiche audible.fr.");
        if (champs.statut === "a_ecouter" && !verif) return erreur("Coche la vérification : « À écouter » n'accepte que des titres confirmés en français.");
        if (champs.statut === "a_ecouter" && !champs.lien) return erreur("Colle le lien de la fiche audible.fr, pour pouvoir revérifier plus tard.");
        champs.verifieFR = verif;
        if (verif && !(edition && l.verifieFR)) champs.dateVerif = aujourdhui();
      }
      if (support === "papier") champs.statut = val("#f-statut");
      if (support === "envie") Object.assign(champs, { conseillePar: val("#f-conseil"), formatVoulu: val("#f-format") });
      if (edition) {
        modifier(l.id, champs);
      } else {
        const prefixe = { audible: "audio", papier: "papier", envie: "envie" }[support];
        etat.livres.push(Object.assign({ id: idDepuisTitre(titre, prefixe), support, statut: support === "envie" ? "envie" : champs.statut, ajoute: maintenant(), maj: maintenant() }, champs));
        if (support === "audible") ui.filtreAudible = ["a_ecouter", "en_cours", "ecoute"].includes(champs.statut) ? champs.statut : ui.filtreAudible;
        sauverUI();
        sauvegarder();
        toast("« " + titre + " » ajouté.");
      }
      fermerFenetre();
    });
  });
}

// Passage vers « À écouter » : la langue doit être vérifiée sur la fiche
function fenetreValidation(l) {
  ouvrirFenetre(`
    <h2>Ajouter à écouter</h2>
    <p class="doux" style="margin:0">« ${esc(l.titre)} » n'entre dans ta liste qu'une fois sa version française confirmée.</p>
    <form id="f-valid" novalidate style="display:grid;gap:12px">
      <div class="champ"><label class="lbl" for="v-lien">Lien de la fiche audible.fr</label><input id="v-lien" inputmode="url" value="${esc(estLienAudibleFr(l.lien) && /\/pd\//.test(l.lien) ? l.lien : "")}" placeholder="https://www.audible.fr/pd/…" autocomplete="off"></div>
      ${l.lien && !/\/pd\//.test(l.lien) ? `<p class="doux petit" style="margin:0">Point de départ : <a href="${esc(l.lien)}" target="_blank" rel="noopener">la page trouvée par Claude</a>. Ouvre le bon tome et colle le lien de sa fiche.</p>` : ""}
      <label class="case" for="v-verif"><input type="checkbox" id="v-verif"><span>J'ai ouvert la fiche : <strong>langue = Français</strong> et le narrateur est francophone.</span></label>
      <p class="erreur" id="v-erreur" hidden></p>
      <div class="actions">
        <button type="button" class="btn-discret" id="v-annuler">Annuler</button>
        <button type="submit" class="btn">Ajouter à écouter</button>
      </div>
    </form>`, dlg => {
    dlg.querySelector("#v-annuler").addEventListener("click", fermerFenetre);
    dlg.querySelector("#f-valid").addEventListener("submit", ev => {
      ev.preventDefault();
      const lien = dlg.querySelector("#v-lien").value.trim();
      const err = msg => { const e = dlg.querySelector("#v-erreur"); e.textContent = msg; e.hidden = false; };
      if (!estLienAudibleFr(lien)) return err("Colle le lien de la fiche sur audible.fr.");
      if (!dlg.querySelector("#v-verif").checked) return err("Coche la vérification de la langue.");
      modifier(l.id, { support: "audible", statut: "a_ecouter", lien, verifieFR: true, dateVerif: aujourdhui() });
      ui.filtreAudible = "a_ecouter";
      sauverUI();
      fermerFenetre();
      toast("« " + l.titre + " » est dans À écouter.");
    });
  });
}

/* ---------- Actions ---------- */

function changerSolde(delta) {
  etat.credits.solde = Math.max(0, (etat.credits.solde || 0) + delta);
}

function agir(btn) {
  const act = btn.dataset.act, id = btn.dataset.id, l = id ? livre(id) : null;
  switch (act) {
    case "ouvrir": ouverts.has(id) ? ouverts.delete(id) : ouverts.add(id); rendre(); return;
    case "filtre-audible": ui.filtreAudible = btn.dataset.f; sauverUI(); rendre(); return;
    case "aller":
      if (btn.dataset.filtre) ui.filtreAudible = btn.dataset.filtre;
      if (btn.dataset.genreFiltre) ui.filtreGenre = btn.dataset.genreFiltre;
      if (btn.dataset.onglet) ui.ongletIdees = btn.dataset.onglet;
      allerA(btn.dataset.vue);
      return;
    case "filtre-genre": ui.filtreGenre = btn.dataset.f; sauverUI(); rendre(); return;
    case "onglet-idees": ui.ongletIdees = btn.dataset.f; sauverUI(); rendre(); return;
    case "tome-acquis": {
      if (!l) return;
      const manq = Array.isArray(l.tomesManquants) ? [...l.tomesManquants] : [];
      const titreTome = manq.length ? manq.shift() : "Tome " + ((l.tomes || []).length + 1);
      modifier(id, { tomes: [...(l.tomes || []), { titre: titreTome, ecoute: false }], tomesManquants: manq });
      toast(`« ${titreTome} » ajouté à la série.`);
      return;
    }
    case "noter-rapide": noterRapide(); return;
    case "voir-fiche": voirFiche(l); return;
    case "fiche-auteur": ficheAuteur(btn.dataset.nom); return;
    case "apercu-tranche": apercuTranche(l, +btn.dataset.i || 0); return;
    case "affichage-genre": ui.affichageGenre = btn.dataset.a; sauverUI(); rendre(); return;
    case "affichage-ecrits": ui.affichageEcrits = btn.dataset.a; sauverUI(); rendre(); return;
    case "choisir-ecrit": ui.ecritChoisi = id; sauverUI(); rendre(); requestAnimationFrame(() => document.querySelector(".ecrit-choisi")?.scrollIntoView({ block: "nearest", behavior: "smooth" })); return;
    case "lettre": document.querySelector(`.groupe[data-lettre="${CSS.escape(btn.dataset.l)}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" }); return;
    case "tri-genre": ui.triGenre = btn.dataset.t; sauverUI(); rendre(); return;
    case "ajouter": formulaireLivre({ type: btn.dataset.type }); return;
    case "scanner": scannerLivre(); return;
    case "lire-ecrit": ouvrirLiseuse(btn.dataset.id); return;
    case "ecouter-ecrit": ouvrirLiseuse(btn.dataset.id, undefined, undefined, true); return;
    case "sommaire-ecrit": { const e = ecrits().find(x => x.id === btn.dataset.id); if (e) sommaireEcrit(e); return; }
    case "modifier": if (l) formulaireLivre({ l }); return;
    case "credit": changerSolde(+btn.dataset.d); sauvegarder(); return;
    case "suppr": suppressionEnAttente = id; rendre(); return;
    case "suppr-non": suppressionEnAttente = null; rendre(); return;
    case "suppr-oui":
      suppressionEnAttente = null;
      etat.livres = etat.livres.filter(x => x.id !== id);
      sauvegarder();
      toast("Livre retiré.");
      return;
    case "exporter": exporter(); return;
  }
  if (!l) return;
  switch (act) {
    case "tome": {
      const tomes = (l.tomes || []).map(t => ({ ...t }));
      tomes[+btn.dataset.i].ecoute = btn.checked;
      modifier(id, { tomes });
      return;
    }
    case "tome-suppr": modifier(id, { tomes: (l.tomes || []).filter((_, i) => i !== +btn.dataset.i) }); return;
    case "note": modifier(id, { note: +btn.dataset.n === l.note ? 0 : +btn.dataset.n }); return;
    case "acheter":
      if (!l.verifieFR || (etat.credits.solde || 0) < 1) return;
      changerSolde(-1);
      modifier(id, { achat: "credit", dateAchat: aujourdhui() });
      toast("1 crédit utilisé pour « " + l.titre + " ».");
      return;
    case "commencer-lecture": modifier(id, { statut: "en_cours", dateDebut: aujourdhui() }); toast("Bonne lecture !"); return;
    case "commencer": modifier(id, { statut: "en_cours", dateDebut: aujourdhui() }); ui.filtreAudible = "en_cours"; sauverUI(); rendre(); return;
    case "terminer": modifier(id, { statut: "ecoute", dateFin: aujourdhui() }); toast("Bravo, « " + l.titre + " » est terminé."); return;
    case "gaspille": modifier(id, { gaspille: true, raison: "crédit gaspillé" }); return;
    case "rembourse": changerSolde(1); modifier(id, { rembourse: true }); toast("Crédit rendu au solde."); return;
    case "lu": modifier(id, { statut: "lu", dateFin: aujourdhui() }); return;
    case "valider": fenetreValidation(l); return;
    case "refuser": modifier(id, { statut: "refuse" }); toast(l.classique ? "Écarté : un autre classique prend sa place." : "Écartée : Claude ne la reproposera pas."); return;
    case "remettre": modifier(id, { statut: "propose" }); return;
    case "deja-lu":
      if (l.classique) {   // un classique déjà lu rejoint tes lectures, et le suivant de la réserve apparaît
        modifier(id, { support: "papier", statut: "lu", rang: null, notes: "Classique déjà lu (signalé depuis Idées)." });
        toast("Rangé dans tes lectures : un autre classique prend sa place.");
        return;
      }
      if (l.axe === "Redécouverte") return;
      modifier(id, { axe: "Redécouverte", notes: /^déjà lu/i.test(l.notes || "") ? l.notes : "Déjà lu. " + (l.notes || "") });
      toast("Marqué déjà lu : l'idée reste en redécouverte. Si tu ne veux pas la réécouter, touche « Pas pour moi ».");
      return;
    case "achete-papier": modifier(id, { support: "papier", statut: "a_lire" }); toast("Rangé dans ta pile à lire."); return;
    case "envie-lue": modifier(id, { support: "papier", statut: "lu", dateFin: aujourdhui() }); toast("Rangé dans tes livres lus."); return;
  }
}

function exporter() {
  const blob = new Blob([JSON.stringify(etat, (k, v) => k === "_sha" ? undefined : v, 1)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "bibliotheque-" + aujourdhui() + ".json";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function importer(fichier) {
  const r = new FileReader();
  r.onload = () => {
    try {
      const d = JSON.parse(String(r.result));
      if (!d || !Array.isArray(d.livres)) throw new Error("format");
      adopterEtat(d);
      etat.modifieLe = maintenant();
      ecrireJSON(CLE_STOCKAGE, etat);
      if (typeof planifierSynchro === "function") planifierSynchro();
      toast("Sauvegarde restaurée : " + pluriel(etat.livres.length, "livre") + ".");
    } catch (e) { toast("Ce fichier n'est pas une sauvegarde de Ma Bibliothèque."); }
  };
  r.readAsText(fichier);
}

/* ---------- Mise à jour de l'appli ---------- */

// Compare la version installée à celle publiée sur GitHub Pages ;
// si elle a changé, on vide les caches et on recharge une seule fois.
async function verifierMiseAJour() {
  try {
    const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
    const v = await r.json();
    if (String(v.version) === VERSION_APPLI) return;
    if (sessionStorage.getItem("maj-tentee") === v.version) return;   // pas de boucle
    sessionStorage.setItem("maj-tentee", v.version);
    toast("Nouvelle version " + v.version + " : mise à jour…");
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update().catch(() => {});
    }
    if (window.caches) for (const k of await caches.keys()) if (k.startsWith("ma-bibliotheque-")) await caches.delete(k);   // les images restent
    setTimeout(() => location.reload(), 600);
  } catch (e) { /* hors ligne : on réessaiera */ }
}

/* ---------- Branchements ---------- */

document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll(".barre button").forEach(b => b.addEventListener("click", () => allerA(b.dataset.vue)));
  $("#btn-reglages").addEventListener("click", () => allerA(ui.vue === "reglages" ? "accueil" : "reglages"));
  $("#btn-recherche").addEventListener("click", () => rechercheGlobale());

  const vue = $("#vue");
  vue.addEventListener("click", ev => {
    const el = ev.target.closest("[data-act]");
    if (el && vue.contains(el)) agir(el);
  });
  vue.addEventListener("submit", ev => {
    const f = ev.target.closest("form.ajout-tome");
    if (!f) return;
    ev.preventDefault();
    const l = livre(f.dataset.id), champ = f.querySelector("input"), titre = champ.value.trim();
    if (!l || !titre) return;
    modifier(l.id, { tomes: [...(l.tomes || []), { titre, ecoute: false }] });
    const nouveau = document.getElementById("tome-" + l.id);
    if (nouveau) nouveau.focus();
  });
  vue.addEventListener("input", ev => {
    if (ev.target.id !== "recherche-genre") return;
    ui.recherche = ev.target.value;
    const total = etat.livres.filter(l => genreDe(l) === ui.vue && categorieGenre(l)).length;
    $("#liste-genre").innerHTML = listeGenreHTML(livresGenre(ui.vue), messageVideGenre(total));
    chargerCouvertures($("#liste-genre"));
  });
  vue.addEventListener("change", ev => {
    if (ev.target.id === "import-fichier" && ev.target.files[0]) importer(ev.target.files[0]);
  });
  $("#fenetre").addEventListener("click", ev => { if (ev.target === ev.currentTarget) fermerFenetre(); });

  ui.vue = "accueil";   // l'appli s'ouvre toujours sur l'accueil
  rendre();
  setTimeout(verifierMiseAJour, 1500);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") verifierMiseAJour(); });
});
