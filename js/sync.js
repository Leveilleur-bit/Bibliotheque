/* ============================================================
   Ma Bibliothèque — synchronisation avec GitHub
   Les données vivent dans un dépôt GitHub PRIVÉ
   (« bibliotheque-donnees », fichier bibliotheque.json).
   Chaque appareil garde une copie locale et se met à jour à
   l'ouverture et quelques secondes après chaque changement.
   Claude lit et complète le même fichier entre deux sessions.
   Même principe que l'appli Mon Potager. Chargé après app.js.
   ============================================================ */
"use strict";

const CLE_SYNCHRO = "maBibliothequeSync";
const CLE_AVANT_SYNCHRO = "maBibliothequeAvantSynchro";
const FICHIER_DONNEES = "bibliotheque.json";
const API_GITHUB = "https://api.github.com";
const FORMAT_DEPOT = /^[\w.-]+\/[\w.-]+$/;
const DEPOT_PAR_DEFAUT = "Leveilleur-bit/Bibliotheque-donnees";

const syncEtat = { enCours: false, statut: "inactif", message: "", minuterie: null, dernierEssai: 0 };

function lireSynchro() { return lireJSON(CLE_SYNCHRO); }
function ecrireSynchro(valeur) {
  if (valeur) ecrireJSON(CLE_SYNCHRO, valeur);
  else { try { localStorage.removeItem(CLE_SYNCHRO); } catch (e) { /* rien */ } }
}
function synchroActive() { const s = lireSynchro(); return !!(s && s.depot && s.jeton); }
function nettoyerDepot(v) { return String(v || "").trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/\/+$/, ""); }

/* ---------- Bouton de l'en-tête ---------- */

function definirStatut(statut, message = "") {
  syncEtat.statut = statut;
  syncEtat.message = message;
  majBoutonSynchro();
}
function majBoutonSynchro() {
  const b = document.getElementById("btn-synchro");
  if (!b) return;
  b.hidden = !synchroActive();
  b.dataset.etat = syncEtat.statut;
  const titres = {
    ok: "Synchronisé avec GitHub",
    attente: "Des changements attendent d'être envoyés : touche pour synchroniser",
    encours: "Synchronisation en cours…",
    erreur: "Erreur de synchronisation : touche pour réessayer",
    inactif: "Synchroniser avec GitHub"
  };
  const titre = syncEtat.message || titres[syncEtat.statut] || titres.inactif;
  b.title = titre;
  b.setAttribute("aria-label", titre);
}

/* ---------- API GitHub ---------- */

async function github(chemin, options = {}, cfg = lireSynchro()) {
  const { permettre404, ...opts } = options;
  let r;
  try {
    r = await fetch(API_GITHUB + chemin, {
      cache: "no-store", ...opts,
      headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + cfg.jeton, ...(opts.headers || {}) }
    });
  } catch (e) { throw new Error("reseau"); }
  if (r.status === 404 && permettre404) return null;
  if (!r.ok) throw new Error("github-" + r.status);
  return r;
}
const cheminContenu = (cfg, chemin) => `/repos/${cfg.depot}/contents/${chemin.split("/").map(encodeURIComponent).join("/")}`;

function texteVersBase64(texte) {
  const octets = new TextEncoder().encode(texte);
  let bin = "";
  for (let i = 0; i < octets.length; i += 0x8000) bin += String.fromCharCode.apply(null, octets.subarray(i, i + 0x8000));
  return btoa(bin);
}
async function lireFichier(chemin, cfg = lireSynchro()) {
  const r = await github(cheminContenu(cfg, chemin), { permettre404: true }, cfg);
  if (!r) return null;
  const j = await r.json();
  let texte;
  if (j.content && j.encoding === "base64") {
    const bin = atob(j.content.replace(/\s/g, ""));
    texte = new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
  } else {
    const brut = await github(cheminContenu(cfg, chemin), { headers: { Accept: "application/vnd.github.raw+json" } }, cfg);
    texte = await brut.text();
  }
  return { sha: j.sha, texte };
}
async function ecrireFichier(chemin, base64, message, sha = null, cfg = lireSynchro()) {
  const corps = { message, content: base64 };
  if (sha) corps.sha = sha;
  await github(cheminContenu(cfg, chemin), { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps) }, cfg);
}

/* ---------- Cycle de synchronisation ---------- */

const etatEstVierge = () => !etat.livres.length;

// Résume ce qui a changé, pour un message de commit lisible par Claude
function messageCommit(avant, apres) {
  const ids = d => new Map((d && Array.isArray(d.livres) ? d.livres : []).map(l => [l.id, l]));
  const a = ids(avant), b = ids(apres);
  const ajoutes = [...b.keys()].filter(k => !a.has(k)).map(k => b.get(k).titre);
  const retires = [...a.keys()].filter(k => !b.has(k)).map(k => a.get(k).titre);
  const modifies = [...b.keys()].filter(k => a.has(k) && JSON.stringify(a.get(k)) !== JSON.stringify(b.get(k))).map(k => b.get(k).titre);
  const parts = [];
  const liste = t => t.slice(0, 4).join(", ") + (t.length > 4 ? "…" : "");
  if (ajoutes.length) parts.push("ajout : " + liste(ajoutes));
  if (modifies.length) parts.push("modif : " + liste(modifies));
  if (retires.length) parts.push("retrait : " + liste(retires));
  if (avant && avant.credits && apres.credits && avant.credits.solde !== apres.credits.solde) parts.push("crédits : " + apres.credits.solde);
  return "Depuis l'appli — " + (parts.join(" ; ") || "mise à jour");
}

/* ---------- Fusion : changements du téléphone + changements de Claude ----------
   On compare chaque côté à la dernière version commune (« base », rangée dans
   IndexedDB) : chacun garde ses changements, livre par livre et champ par champ.
   Si les deux ont touché au même champ, le plus récent l'emporte. */
const leger = d => { const { ecrits, ...reste } = d; return JSON.parse(JSON.stringify(reste)); };
const pareil = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function fusionnerChamps(b, l, d, localPlusRecent) {
  const r = {};
  for (const k of new Set([...Object.keys(d), ...Object.keys(l)])) {
    const v = pareil(l[k], d[k]) ? d[k] : pareil(l[k], b[k]) ? d[k] : pareil(d[k], b[k]) ? l[k] : localPlusRecent ? l[k] : d[k];
    if (v !== undefined) r[k] = v;
  }
  return r;
}
function fusionnerListes(b, l, d, cle) {
  const M = t => new Map((t || []).map(x => [cle(x), x]));
  const mb = M(b), ml = M(l), md = M(d), r = [];
  for (const [k, xd] of md) {
    const xl = ml.get(k), xb = mb.get(k);
    if (xl) r.push(fusionnerChamps(xb || {}, xl, xd, String(xl.maj || "") > String(xd.maj || "")));
    else if (!xb || !pareil(xb, xd)) r.push(xd);          // ajouté ou modifié là-bas ; sinon, retiré ici
  }
  for (const [k, xl] of ml) if (!md.has(k) && (!mb.has(k) || !pareil(mb.get(k), xl))) r.push(xl);
  return r;
}
function fusionnerEtats(base, local, distant) {
  const b = base || {}, l = leger(local), d = leger(distant);
  const recent = String(l.modifieLe || "") > String(d.modifieLe || "");
  const r = fusionnerChamps(b, l, d, recent);
  r.livres = fusionnerListes(b.livres, l.livres, d.livres, x => x.id);
  r.exclus = fusionnerListes(b.exclus, l.exclus, d.exclus, x => x.titre + "|" + (x.auteur || ""));
  r.credits = fusionnerChamps(b.credits || {}, l.credits, d.credits, recent);
  // un crédit dépensé ici et un crédit ajouté là-bas comptent tous les deux
  if (b.credits) r.credits.solde = Math.max(0, (d.credits.solde || 0) + (l.credits.solde || 0) - (b.credits.solde || 0));
  return r;
}

/* ---------- Mes écrits : un fichier par livre (ecrits/<id>.json) ----------
   bibliotheque.json ne porte que la fiche de chaque écrit. GitHub donne une empreinte
   par fichier : on ne télécharge que les livres dont l'empreinte a changé.
   L'appli ne modifie jamais ces fichiers. Une fiche qui contient encore ses chapitres
   (ancien format) est lue telle quelle. */
async function majEcrits(fiches) {
  if (!Array.isArray(fiches)) return false;
  const cfg = lireSynchro();
  const empreintes = new Map();
  if (fiches.some(f => !Array.isArray(f.chapitres))) {
    const r = await github(cheminContenu(cfg, "ecrits"), { permettre404: true }, cfg);
    if (r) for (const f of await r.json()) empreintes.set(f.name, f.sha);
  }
  const ici = new Map((Array.isArray(etat.ecrits) ? etat.ecrits : []).map(e => [e.id, e]));
  let rates = 0;
  const res = new Array(fiches.length);
  const file = fiches.map((f, i) => [f, i]);
  const ouvrier = async () => {
    for (let t; (t = file.shift());) {
      const [f, i] = t, l = ici.get(f.id), sha = empreintes.get(f.id + ".json");
      if (Array.isArray(f.chapitres)) { res[i] = f; continue; }
      if (l && (!sha || l._sha === sha)) { res[i] = { ...f, chapitres: l.chapitres || [], _sha: l._sha }; continue; }
      try {
        if (!sha) throw new Error("absent");
        const r = await github(cheminContenu(cfg, "ecrits/" + f.id + ".json"), { headers: { Accept: "application/vnd.github.raw+json" } }, cfg);
        const j = await r.json();
        if (!Array.isArray(j.chapitres)) throw new Error("format");
        res[i] = { ...f, chapitres: j.chapitres, _sha: sha };
      } catch (e) {
        rates++;   // on garde l'ancien texte et on réessaiera à la prochaine synchro
        res[i] = { ...f, chapitres: (l && l.chapitres) || [], _sha: l && l._sha };
      }
    }
  };
  await Promise.all([1, 2, 3, 4].map(ouvrier));
  const fiche = e => { const { chapitres, ...x } = e; return x; };
  const avant = etat.ecrits || [];
  const change = avant.length !== res.length || res.some((e, i) => !pareil(fiche(e), fiche(avant[i])) || (!e._sha && !pareil(e.chapitres, avant[i].chapitres)));
  if (change) {
    etat.ecrits = res;
    ecrireJSON(CLE_STOCKAGE, etat);
    if (ui.vue === "ecrits" || ui.vue === "accueil") rendre();
  }
  if (rates) toast(pluriel(rates, "livre") + " de tes écrits n'" + (rates > 1 ? "ont" : "a") + " pas pu être mis à jour : je réessaierai.");
  return change;
}

async function cycleSynchro() {
  await ecritsCharges;
  let resultat = "";
  for (let essai = 0; ; essai++) {
    const distant = await lireFichier(FICHIER_DONNEES);
    const brut = distant ? JSON.parse(distant.texte) : null;
    const dist = brut ? normaliser(brut) : null;
    let base = await idbLire("base").catch(() => null);
    // plus aucune attente d'ici à l'envoi : ce que tu touches entre-temps n'est jamais perdu
    const s = lireSynchro();
    if (!s) return "à jour";
    const derniere = s.versionSynchro || null;
    const vierge = etatEstVierge();
    const versionDistante = dist ? dist.modifieLe || null : null;
    const changementLocal = !vierge && (!derniere || etat.modifieLe !== derniere);
    if (!base && !vierge && derniere && etat.modifieLe === derniere) base = leger(etat);
    if (base && (base.modifieLe || null) !== derniere) base = null;   // base périmée : fusion sans suppression
    // on compare aussi le contenu : une mise à jour faite sans toucher à « modifieLe » est vue quand même
    const changementDistant = !!dist && (!derniere || versionDistante !== derniere || (!!base && !pareil(base, leger(dist))));

    const retenir = (version, donnees) => { ecrireSynchro({ ...lireSynchro(), versionSynchro: version }); return idbPoser("base", leger(normaliser(donnees))).catch(() => {}); };

    if (dist && (vierge || (changementDistant && !changementLocal))) {
      if (!vierge) ecrireJSON(CLE_AVANT_SYNCHRO, etat);
      adopterEtat({ ...dist, ecrits: etat.ecrits });
      await retenir(versionDistante, dist);
      resultat = resultat || "reçu";
    } else if (changementLocal && versionDistante !== etat.modifieLe) {
      if (changementDistant) {
        ecrireJSON(CLE_AVANT_SYNCHRO, etat);
        const fusion = fusionnerEtats(base, etat, dist);
        fusion.modifieLe = maintenant();
        adopterEtat({ ...fusion, ecrits: etat.ecrits });
        retenir(versionDistante, dist);
        resultat = "fusionné";
      }
      const version = etat.modifieLe;
      // les fiches d'écrits sont celles de GitHub, reprises telles quelles
      const envoi = { ...etat, ecrits: brut && Array.isArray(brut.ecrits) ? brut.ecrits : (etat.ecrits || []).map(({ _sha, ...e }) => e) };
      const texte = JSON.stringify(envoi, null, 1);
      try { await ecrireFichier(FICHIER_DONNEES, texteVersBase64(texte), messageCommit(dist, envoi), distant ? distant.sha : null); }
      catch (e) {
        // GitHub a changé pendant l'envoi : on relit et on refait la fusion
        if (essai < 3 && /github-(409|422)/.test(e.message)) continue;
        throw e;
      }
      await retenir(version, JSON.parse(texte));
      resultat = resultat || "envoyé";
    } else if (dist) await retenir(versionDistante, dist);

    if (brut && await majEcrits(brut.ecrits)) resultat = resultat || "reçu";
    if (etat.modifieLe !== (lireSynchro() || {}).versionSynchro && essai < 3 && etat.modifieLe && dist) continue;   // touché pendant l'échange
    return resultat || "à jour";
  }
}

/* ---------- Position de lecture, partagée entre les appareils (lecture.json) ----------
   Pour chaque livre, la position la plus récente l'emporte. */
const FICHIER_LECTURE = "lecture.json";
let minuterieLecture = null, lectureEnCours = false;
const canonique = p => JSON.stringify(Object.keys(p).sort().map(k => [k, ...["c", "y", "p", "d", "fini"].map(x => p[k][x] ?? null)]));

async function synchroLecture() {
  if (!synchroActive() || lectureEnCours) return;
  lectureEnCours = true;
  try {
    for (let essai = 0; essai < 3; essai++) {
      const f = await lireFichier(FICHIER_LECTURE);
      let la = {};
      try { la = (f && JSON.parse(f.texte).pos) || {}; } catch (e) { /* fichier abîmé : on repart d'ici */ }
      const l = lireLecture(), ici = l.pos || {}, res = { ...la };
      for (const id of Object.keys(ici)) if (!la[id] || (ici[id].d || 0) >= (la[id].d || 0)) res[id] = ici[id];
      if (canonique(res) !== canonique(ici)) {
        // le livre ouvert à l'écran garde sa position
        if (typeof liseuse !== "undefined" && liseuse && ici[liseuse.id]) l.pos = { ...res, [liseuse.id]: ici[liseuse.id] };
        else l.pos = res;
        ecrireLecture(l);
        if (!(typeof liseuse !== "undefined" && liseuse) && (ui.vue === "ecrits" || ui.vue === "accueil")) rendre();
      }
      if (canonique(res) === canonique(la)) return;
      try { await ecrireFichier(FICHIER_LECTURE, texteVersBase64(JSON.stringify({ pos: res }, null, 1)), "Position de lecture", f ? f.sha : null); return; }
      catch (e) { if (!/github-(409|422)/.test(e.message)) throw e; }
    }
  } catch (e) { /* hors ligne : ce sera pour la prochaine fois */ }
  finally { lectureEnCours = false; }
}
function planifierLecture() {
  if (!synchroActive()) return;
  clearTimeout(minuterieLecture);
  minuterieLecture = setTimeout(synchroLecture, 1500);
}

function messageErreur(e) {
  const m = String(e && e.message || e);
  if (m === "reseau") return "Pas de réseau : la synchronisation reprendra plus tard.";
  if (m === "github-401") return "GitHub refuse le jeton : il est faux ou a expiré. Crée-en un nouveau et colle-le dans les réglages.";
  if (m === "github-403") return "Le jeton n'a pas le droit d'écrire dans ce dépôt : donne-lui la permission « Contents : Read and write ».";
  if (m === "github-404") return "Dépôt introuvable : vérifie son nom (propriétaire/dépôt) et que le jeton y a bien accès.";
  if (m === "github-409" || m === "github-422") return "Le fichier a changé sur GitHub pendant l'envoi : réessaie, je récupérerai d'abord la dernière version.";
  if (/github-/.test(m)) return "GitHub a répondu par une erreur (" + m.replace("github-", "") + ").";
  if (m.includes("JSON")) return "Le fichier bibliotheque.json sur GitHub est mal formé : demande à Claude de le réparer.";
  return "La synchronisation a échoué (" + m + ").";
}

async function synchroniser({ manuel = false } = {}) {
  if (!synchroActive() || syncEtat.enCours) return;
  clearTimeout(syncEtat.minuterie);
  syncEtat.enCours = true;
  syncEtat.dernierEssai = Date.now();
  definirStatut("encours");
  try {
    const resultat = await cycleSynchro();
    ecrireSynchro({ ...lireSynchro(), derniereSynchro: new Date().toISOString() });
    definirStatut("ok");
    synchroLecture();
    if (resultat === "fusionné") toast("Tes changements et ceux de GitHub ont été réunis.");
    else if (manuel) toast(resultat === "reçu" ? "Bibliothèque mise à jour depuis GitHub." : resultat === "envoyé" ? "Changements envoyés sur GitHub." : "Déjà à jour.");
    else if (resultat === "reçu") toast("Bibliothèque mise à jour depuis GitHub.");
  } catch (e) {
    definirStatut("erreur", messageErreur(e));
    if (manuel) toast(messageErreur(e));
  } finally {
    syncEtat.enCours = false;
    rendreReglages();
  }
}

// Appelée par sauvegarder() après chaque modification
function planifierSynchro() {
  if (!synchroActive()) return;
  clearTimeout(syncEtat.minuterie);
  definirStatut("attente");
  syncEtat.minuterie = setTimeout(() => synchroniser(), 4000);
}

/* ---------- Réglages ---------- */

function carteSynchroHTML() {
  const s = lireSynchro();
  const actif = synchroActive();
  const derniere = s && s.derniereSynchro ? new Date(s.derniereSynchro) : null;
  const avant = !!lireJSON(CLE_AVANT_SYNCHRO);
  const statut = syncEtat.enCours ? "Synchronisation en cours…"
    : syncEtat.statut === "erreur" ? "⚠️ " + syncEtat.message
    : syncEtat.statut === "attente" ? "Des changements attendent d'être envoyés."
    : derniere ? "✓ À jour." : "Pas encore synchronisé.";
  return `
    <section class="carte" id="rg-synchro">
      <h2>Synchronisation GitHub</h2>
      ${actif ? `
        <p class="doux">Ta bibliothèque est rangée dans <strong>${esc(s.depot)}</strong>. L'appli s'y met à jour à l'ouverture et quelques secondes après chaque changement. Claude lit et complète le même fichier.</p>
        <p class="petit">${esc(statut)}${derniere ? " Dernière synchronisation : " + esc(derniere.toLocaleString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })) + "." : ""}</p>
        <div class="rangee">
          <button class="btn" id="sy-lancer"${syncEtat.enCours ? " disabled" : ""}>Synchroniser maintenant</button>
          <button class="btn-discret" id="sy-verifier">Vérifier la configuration</button>
          ${avant ? `<button class="btn-discret" id="sy-avant">Retrouver la version d'avant la dernière réception</button>` : ""}
          <button class="btn-discret" id="sy-deconnecter">Arrêter sur cet appareil</button>
        </div>
        <div id="sy-diag" class="diag" aria-live="polite"></div>`
      : `
        <p class="doux">Pour retrouver ta bibliothèque sur tous tes appareils et laisser Claude la compléter, l'appli range tes données dans ton dépôt GitHub privé.</p>
        <div class="champ"><label class="lbl" for="sy-depot">Dépôt des données</label>
          <input id="sy-depot" type="text" autocomplete="off" spellcheck="false" autocapitalize="off" value="${esc((s && s.depot) || DEPOT_PAR_DEFAUT)}"></div>
        <div class="champ"><label class="lbl" for="sy-jeton">Jeton d'accès GitHub</label>
          <input id="sy-jeton" type="password" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="github_pat_…"></div>
        <div class="rangee">
          <button class="btn" id="sy-enregistrer">Enregistrer et synchroniser</button>
          <button class="btn-discret" id="sy-verifier">Vérifier</button>
        </div>
        <div id="sy-diag" class="diag" aria-live="polite"></div>
        <details class="repli" open>
          <summary>Créer le jeton (une seule fois)</summary>
          <ol class="etapes">
            <li>Ouvre la page de <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener"><strong>création de jeton « fine-grained »</strong></a> : nom « Bibliothèque », expiration d'un an.</li>
            <li><em>Repository access</em> → <strong>Only select repositories</strong> → <code>bibliotheque-donnees</code> uniquement.</li>
            <li><em>Permissions → Repository permissions</em> : <strong>Contents</strong> sur <strong>Read and write</strong>, puis <strong>Generate token</strong>.</li>
            <li>Copie le jeton (il commence par <code>github_pat_</code>) et colle-le ici.</li>
          </ol>
          <p class="doux petit">Le jeton reste sur cet appareil et ne donne accès qu'à ce dépôt. Ne le colle jamais ailleurs, pas même dans une conversation. Si ton téléphone est perdu, supprime le jeton sur GitHub.</p>
        </details>`}
    </section>`;
}

async function diagnostiquerSynchro(zone) {
  const sortie = zone.querySelector("#sy-diag");
  const enreg = lireSynchro() || {};
  const champDepot = zone.querySelector("#sy-depot"), champJeton = zone.querySelector("#sy-jeton");
  const depot = nettoyerDepot((champDepot && champDepot.value) || enreg.depot);
  const jeton = String((champJeton && champJeton.value) || enreg.jeton || "").trim();
  const cfg = { depot, jeton };
  const etapes = [];
  const dessiner = enCours => {
    sortie.innerHTML = etapes.map(e => `<div class="diag-ligne ${e.ok ? "ok" : "ko"}"><span>${e.ok ? "✓" : "✗"}</span><div><strong>${esc(e.titre)}</strong>${e.aide ? `<div class="petit doux">${esc(e.aide)}</div>` : ""}</div></div>`).join("")
      + (enCours ? `<div class="diag-ligne"><span>…</span><div>${esc(enCours)}</div></div>` : "");
  };
  const ajouter = (ok, titre, aide) => { etapes.push({ ok, titre, aide }); dessiner(); return ok; };
  if (!ajouter(FORMAT_DEPOT.test(depot), "Nom du dépôt", FORMAT_DEPOT.test(depot) ? depot : "Écris-le sous la forme propriétaire/nom, par exemple " + DEPOT_PAR_DEFAUT + ".")) return;
  if (!ajouter(jeton.length >= 20, "Jeton d'accès", jeton.length >= 20 ? "" : "Colle le jeton GitHub (il commence par github_pat_).")) return;
  dessiner("Connexion au dépôt…");
  let infos;
  try { infos = await (await github(`/repos/${depot}`, {}, cfg)).json(); }
  catch (e) { ajouter(false, "Accès au dépôt", messageErreur(e)); return; }
  ajouter(true, "Accès au dépôt");
  ajouter(!!infos.private, "Dépôt privé", infos.private ? "" : "Ce dépôt est public : tout le monde peut lire ta bibliothèque. Si ça te gêne, passe-le en privé (Settings → Change visibility).");
  try {
    const f = await lireFichier(FICHIER_DONNEES, cfg);
    ajouter(true, "Lecture des données", f ? "Une bibliothèque est déjà enregistrée : elle sera récupérée." : "Pas encore de données : ta bibliothèque sera envoyée à la première synchronisation.");
  } catch (e) { ajouter(false, "Lecture des données", messageErreur(e)); return; }
  etapes.push({ ok: true, titre: "Tout est prêt", aide: synchroActive() ? "" : "Touche « Enregistrer et synchroniser »." });
  dessiner();
}

function brancherSynchro(zone) {
  const verifier = zone.querySelector("#sy-verifier");
  if (verifier) verifier.addEventListener("click", () => diagnostiquerSynchro(zone));
  const enregistrer = zone.querySelector("#sy-enregistrer");
  if (enregistrer) enregistrer.addEventListener("click", () => {
    const depot = nettoyerDepot(zone.querySelector("#sy-depot").value);
    const jeton = zone.querySelector("#sy-jeton").value.trim();
    if (!FORMAT_DEPOT.test(depot)) { toast("Écris le dépôt sous la forme propriétaire/nom."); return; }
    if (jeton.length < 20) { toast("Colle le jeton GitHub (il commence par github_pat_)."); return; }
    ecrireSynchro({ depot, jeton });
    majBoutonSynchro();
    rendreReglages();
    synchroniser({ manuel: true });
  });
  const lancer = zone.querySelector("#sy-lancer");
  if (lancer) lancer.addEventListener("click", () => synchroniser({ manuel: true }));
  const deco = zone.querySelector("#sy-deconnecter");
  if (deco) deco.addEventListener("click", () => {
    if (!confirm("Arrêter la synchronisation sur cet appareil ? Tes données restent sur l'appareil et sur GitHub.")) return;
    clearTimeout(syncEtat.minuterie);
    ecrireSynchro(null);
    definirStatut("inactif");
    rendreReglages();
    toast("Synchronisation arrêtée sur cet appareil.");
  });
  const avant = zone.querySelector("#sy-avant");
  if (avant) avant.addEventListener("click", () => {
    const ancien = lireJSON(CLE_AVANT_SYNCHRO);
    if (!ancien) return;
    if (!Array.isArray(ancien.ecrits)) ancien.ecrits = etat.ecrits;
    adopterEtat(ancien);
    etat.modifieLe = new Date().toISOString();
    ecrireJSON(CLE_STOCKAGE, etat);
    try { localStorage.removeItem(CLE_AVANT_SYNCHRO); } catch (e) { /* rien */ }
    toast("Version précédente retrouvée. La prochaine synchronisation l'enverra sur GitHub.");
    planifierSynchro();
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const b = document.getElementById("btn-synchro");
  if (b) b.addEventListener("click", () => synchroniser({ manuel: true }));
  majBoutonSynchro();
  if (synchroActive()) ecritsCharges.then(() => setTimeout(() => synchroniser(), 300));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && liseuse) synchroLecture();
    if (document.visibilityState === "visible" && synchroActive() && Date.now() - syncEtat.dernierEssai > 60000) synchroniser();
  });
});
