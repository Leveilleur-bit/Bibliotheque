/* ============================================================
   Mes écrits — Ma Bibliothèque
   - onglet « Écrits » : les livres écrits avec Claude
   - liseuse plein écran : thème, taille du texte, chapitres,
     reprise là où on s'est arrêté
   Le texte vit dans bibliotheque.json → ecrits[].chapitres
   (copié depuis le manuscrit Claude par Claude).
   ============================================================ */

const CLE_LECTURE = "maBibliothequeLecture";   // position de lecture et réglages, par appareil
const lireLecture = () => lireJSON(CLE_LECTURE) || { reglages: { theme: "sepia", taille: 19 }, pos: {} };
const ecrireLecture = v => ecrireJSON(CLE_LECTURE, v);
const ecrits = () => Array.isArray(etat.ecrits) ? etat.ecrits : [];

/* ---------- Petit Markdown → HTML (paragraphes, italique, gras, citations, séparateurs) ---------- */
function mdEnHTML(md) {
  const enLigne = t => esc(t)
    .replace(/\\([*_~])/g, "$1")   // astérisques échappés par l'export du manuscrit
    .replace(/~~(.+?)~~/g, "<s>$1</s>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/\n/g, "<br>");
  return String(md || "").replace(/\r/g, "").split(/\n{2,}/).map(b => b.trim()).filter(Boolean).map(b => {
    if (/^#{1,6}\s/.test(b)) return `<h3>${enLigne(b.replace(/^#+\s*/, ""))}</h3>`;
    if (/^(\\?\*\s*){3,}$|^-{3,}$|^_{3,}$/.test(b)) return `<p class="ornement" aria-hidden="true">❦</p>`;
    // citation ou vers : les lignes « > » vides séparent les vers, pas des paragraphes
    if (/^>/.test(b)) return `<blockquote>${enLigne(b.replace(/^>\s?/gm, "").replace(/\n{2,}/g, "\n").trim())}</blockquote>`;
    return `<p>${enLigne(b)}</p>`;
  }).join("");
}

/* ---------- Onglet Écrits ---------- */
// Livre lu ou écouté jusqu'au bout : marqué à la fin de l'écoute ou de la lecture,
// ou déduit d'une ancienne position arrêtée sur le dernier paragraphe du dernier chapitre
function livreFini(e, pos) {
  const n = (e.chapitres || []).length;
  if (!pos || !n) return false;
  if (pos.fini) return true;
  if (pos.c < n - 1) return false;
  if ((pos.y || 0) >= 0.97) return true;
  const paras = String(e.chapitres[n - 1].texte || "").split(/\n\s*\n/).filter(t => t.trim() && !/^(❦|-{3,}|(\\?\*\s*){3,})$/.test(t.trim())).length;
  return pos.p != null && pos.p >= paras - 2;   // + le titre lu en premier, avec une marge
}
function marquerFini(id) {
  const l = lireLecture();
  l.pos[id] = Object.assign(l.pos[id] || {}, { fini: true, d: Date.now() });
  ecrireLecture(l);
}

// Couverture introuvable (site pas encore à jour juste après l'ajout d'un livre) :
// on réessaie toutes les 20 s pendant 3 minutes, sans passer par le cache
function couvEcritKO(img) {
  const n = Number(img.dataset.essais || 0);
  if (n >= 9) return;
  img.dataset.essais = n + 1;
  setTimeout(() => { if (img.isConnected) img.src = img.getAttribute("src").split("?")[0] + "?r=" + Date.now(); }, 20000);
}

// regroupe les écrits par cycle, dans l'ordre où les cycles apparaissent
function parCycles(liste) {
  const m = new Map();
  liste.forEach(e => { const c = e.cycle || e.serie || "Autres écrits"; if (!m.has(c)) m.set(c, []); m.get(c).push(e); });
  return [...m].map(([nom, livres]) => ({ nom, livres, note: (livres.find(x => x.cycleNote) || {}).cycleNote || "" }));
}
// au-dessus des cycles, l'univers qui les rassemble (ex. Les Chroniques d'Ambroise)
function parUnivers(liste) {
  const m = new Map();
  liste.forEach(e => { const u = e.univers || ""; if (!m.has(u)) m.set(u, []); m.get(u).push(e); });
  return [...m].map(([nom, livres]) => ({ nom, cycles: parCycles(livres), note: (livres.find(x => x.universNote) || {}).universNote || "" }));
}
const enteteUnivers = u => u.nom ? `<div class="univers-tete"><h2 class="univers-titre">${esc(u.nom)}</h2>${u.note ? `<p class="doux petit">${esc(u.note)}</p>` : ""}<p class="doux petit">${pluriel(u.cycles.length, "cycle")}</p></div>` : "";
// les cycles d'un seul livre qui se suivent partagent un même rayon, sans changer l'ordre
function rayonner(cycles) {
  const r = [];
  for (const c of cycles) {
    const d = r[r.length - 1];
    if (c.livres.length === 1 && d && d.seuls && d.livres.length < 6) { d.livres.push(c.livres[0]); d.cycles.push(c); }
    else r.push({ seuls: c.livres.length === 1, livres: c.livres.slice(), cycles: [c] });
  }
  return r;
}
const enteteRayon = (r, choisi, seul) => {
  if (r.cycles.length === 1) return enteteCycle(r.cycles[0], seul);
  const c = r.cycles.find(x => x.livres.includes(choisi));
  return `<div class="cycle-tete"><h3 class="cycle-titre">${r.cycles.map(x => esc(x.nom)).join(" <span class=\"doux\">·</span> ")}</h3>${c && c.note ? `<p class="doux petit">${esc(c.note)}</p>` : ""}</div>`;
};
const enteteCycle = (c, seul) => seul ? "" : `<div class="cycle-tete"><h3 class="cycle-titre">${esc(c.nom)}</h3>${c.note ? `<p class="doux petit">${esc(c.note)}</p>` : ""}</div>`;

// largeur/hauteur d'un dos, pour que tout un rayon tienne dans l'écran
const ratioDos = e => !e.dos ? .057 : /fresque/.test(e.dos) ? .075 : /dos-(mot-pour-mot|royaumes)-\d-p/.test(e.dos) ? .167 : /dos-(noyee|cloche|kerlaouen|comptes)/.test(e.dos) ? .057 : /dos-prologue/.test(e.dos) ? .0711 : .133;

function vueEcrits() {
  const ordre = ecrits().slice();
  if (!ordre.length) return `<div class="vide">Aucun écrit pour l'instant. Quand tu écris un livre avec Claude, demande-lui de l'ajouter ici.</div>`;
  const lecture = lireLecture();
  // le livre en cours de lecture ou d'écoute (le plus récemment ouvert) passe en haut
  const vu = e => (!livreFini(e, lecture.pos[e.id]) && lecture.pos[e.id] && lecture.pos[e.id].d) || 0;
  const liste = ordre.slice().sort((a, b) => vu(b) - vu(a));
  const etagere = ui.affichageEcrits !== "liste";
  const bascule = `<div class="tri" role="group" aria-label="Affichage">Afficher en
      <button class="btn-discret" data-act="affichage-ecrits" data-a="etagere" aria-pressed="${etagere}">bibliothèque</button>
      <button class="btn-discret" data-act="affichage-ecrits" data-a="liste" aria-pressed="${!etagere}">liste</button>
    </div>`;
  if (etagere) {
    // les dos suivent l'ordre de lecture ; touché, un livre sort du rang et sa fiche s'affiche dessous
    const choisi = ordre.find(e => e.id === ui.ecritChoisi) || liste[0];
    const dosDe = e => {
      const sel = e === choisi ? " choisi" : "";
      const etiquette = `${e.serie ? e.serie + ", livre " + e.tome + " : " : ""}${e.titre}`;
      return e.dos
        ? `<button class="dos-ecrit${sel}" data-act="choisir-ecrit" data-id="${esc(e.id)}" aria-label="${esc(etiquette)}" aria-pressed="${!!sel}"><img src="${esc(e.dos)}" alt="" onerror="couvEcritKO(this)"></button>`
        : `<button class="dos-ecrit dos-maison${sel}" data-act="choisir-ecrit" data-id="${esc(e.id)}" aria-label="${esc(etiquette)}" aria-pressed="${!!sel}"><span>${esc(e.titre)}</span></button>`;
    };
    const univers = parUnivers(ordre);
    const rayons = univers.map(u => enteteUnivers(u) + rayonner(u.cycles).map(c => `${enteteRayon(c, choisi, univers.length < 2 && u.cycles.length < 2)}
    <div class="biblio-ecrits${c.seuls ? " rayon-bas" : ""}" style="--h:min(var(--hmax), calc((100vw - 64px) / ${c.livres.reduce((t, e) => t + ratioDos(e), 0).toFixed(3)}))"><div class="dos-rang" role="list">${c.livres.map(dosDe).join("")}</div></div>
    ${c.livres.includes(choisi) ? `<div class="liste ecrit-choisi">${carteEcrit(choisi, lecture, true)}</div>` : ""}`).join("")).join("");
    return `${bascule}
    ${rayons}
    <p class="doux petit legende-etagere">Les livres sont rangés dans l'ordre de lecture de chaque cycle. Touche un dos pour le sortir du rayon : sa fiche s'ouvre juste sous son rayon.</p>`;
  }
  return `
    <p class="intro">Les livres que tu écris avec Claude, à lire ou à écouter comme de vrais livres.</p>
    ${bascule}
    ${parUnivers(liste).map((u, _, tous) => enteteUnivers(u) + u.cycles.map(c => `${enteteCycle(c, tous.length < 2 && u.cycles.length < 2)}<div class="liste">${c.livres.map(e => carteEcrit(e, lecture)).join("")}</div>`).join("")).join("")}`;
}

function carteEcrit(e, lecture, toujoursOuvert) {
      const cle = "ecrit-" + e.id, ouvert = toujoursOuvert || ouverts.has(cle);
      const n = (e.chapitres || []).length, prevus = Math.max(n, Number(e.chapitresPrevus) || 0);
      const pos = lecture.pos[e.id];
      const fini = livreFini(e, pos);
      const reprise = fini ? "Relire" : pos && n ? `Reprendre : ${esc(titreChapitreCourt(e.chapitres[Math.min(pos.c, n - 1)].titre))}` : "Lire";
      const couv = e.couverture
        ? `<span class="couv"><img src="${esc(e.couverture)}" alt="" loading="lazy" onerror="couvEcritKO(this)"></span>`
        : `<span class="couv couv-ko">${couvertureMaisonHTML({ id: e.id, titre: e.titre, auteur: e.auteurs })}</span>`;
      return `
      <article class="livre">
        <button class="livre-tete" ${toujoursOuvert ? "" : `data-act="ouvrir" data-id="${esc(cle)}" aria-expanded="${ouvert}"`}>
          ${couv}
          <span><span class="livre-titre">${esc(e.titre)}</span><span class="livre-meta">${esc(e.auteurs || "")}${e.genre ? " · " + esc(e.genre) : ""}</span></span>
          ${toujoursOuvert ? "" : `<span class="chevron" aria-hidden="true">▶</span>`}
        </button>
        <div class="rangee">
          <span class="pastille support">Mon livre</span>
          <span class="pastille ${e.statut === "fini" ? "ok" : "accent"}">${e.statut === "fini" ? "Terminé" : "En cours d'écriture"}</span>
          <span class="pastille neutre">${n}/${pluriel(prevus, "chapitre")}</span>
          ${fini ? `<span class="pastille ok">✓ Lu jusqu'au bout</span>` : ""}
        </div>
        ${ouvert ? `
          ${e.accroche ? `<p class="resume">${esc(e.accroche)}</p>` : ""}
          ${prevus && n < prevus ? `<div class="progression" role="img" aria-label="${n} chapitres écrits sur ${prevus}"><span style="width:${Math.round(n / prevus * 100)}%"></span></div>` : ""}
          ${e.lienDoc ? `<p class="livre-notes"><a href="${esc(e.lienDoc)}" target="_blank" rel="noopener">Manuscrit dans Claude ↗</a>${e.maj ? ` · texte mis à jour le ${new Date(e.maj).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })}` : ""}</p>` : ""}` : ""}
        ${n ? `<div class="rangee">
          <button class="btn" data-act="lire-ecrit" data-id="${esc(e.id)}">${reprise}</button>
          <button class="btn-sec" data-act="ecouter-ecrit" data-id="${esc(e.id)}">▶ Écouter</button>
          ${n > 1 ? `<button class="btn-discret" data-act="sommaire-ecrit" data-id="${esc(e.id)}">Sommaire</button>` : ""}
        </div>` : ""}
      </article>`;
}

const titreChapitreCourt = t => String(t).replace(/^Chapitre\s+([IVXLC\d]+)\s*[—–-]\s*/i, "$1. ");

function sommaireEcrit(e) {
  const pos = lireLecture().pos[e.id];
  ouvrirFenetre(`
    <button class="btn-discret fermer-coin" data-fen-act="fermer" aria-label="Fermer">✕</button>
    <h2>${esc(e.titre)}</h2>
    <div class="sommaire">${(e.chapitres || []).map((c, i) => `
      <button class="sommaire-ligne${pos && pos.c === i ? " en-cours" : ""}" data-fen-act="chap" data-i="${i}">${esc(c.titre)}${pos && pos.c === i ? ` <span class="doux petit">· tu en es là</span>` : ""}</button>`).join("")}
      ${(Number(e.chapitresPrevus) || 0) > (e.chapitres || []).length ? `<p class="doux petit">La suite est en cours d'écriture.</p>` : ""}
    </div>`, dlg => {
    dlg.onclick = ev => {
      const el = ev.target.closest("[data-fen-act]");
      if (!el) return;
      fermerFenetre();
      if (el.dataset.fenAct === "chap") ouvrirLiseuse(e.id, +el.dataset.i, 0);
    };
  });
}

// Accueil : le livre ouvert en dernier, à reprendre d'une touche
function repriseAccueilHTML() {
  const pos = lireLecture().pos;
  const e = ecrits().filter(x => pos[x.id] && pos[x.id].d && (x.chapitres || []).length && !livreFini(x, pos[x.id])).sort((a, b) => pos[b.id].d - pos[a.id].d)[0];
  if (!e) return "";
  const p = pos[e.id], n = e.chapitres.length, c = Math.min(p.c || 0, n - 1);
  return `
    <section class="carte accueil-bloc">
      <div class="section-titre"><h2>Reprendre ma lecture</h2><button class="btn-discret" data-act="aller" data-vue="ecrits">Mes écrits ›</button></div>
      <div class="reprise">
        ${e.couverture ? `<img src="${esc(e.couverture)}" alt="" onerror="couvEcritKO(this)">` : ""}
        <div><b>${esc(e.titre)}</b><div class="doux petit">${esc(titreChapitreCourt(e.chapitres[c].titre))} · ${c + 1}/${n}</div>
          <div class="progression" role="img" aria-label="Chapitre ${c + 1} sur ${n}"><span style="width:${Math.round((c + (p.y || 0)) / n * 100)}%"></span></div></div>
      </div>
      <div class="rangee"><button class="btn" data-act="lire-ecrit" data-id="${esc(e.id)}">Reprendre</button><button class="btn-sec" data-act="ecouter-ecrit" data-id="${esc(e.id)}">▶ Écouter</button></div>
    </section>`;
}

/* ---------- Liseuse ---------- */
let liseuse = null;   // { id, c, el }

function ouvrirLiseuse(id, chapitre, defil, ecouter) {
  const e = ecrits().find(x => x.id === id);
  if (!e || !(e.chapitres || []).length) return;
  const lecture = lireLecture();
  // un livre terminé repart du début
  if (chapitre == null && livreFini(e, lecture.pos[id])) { delete lecture.pos[id]; ecrireLecture(lecture); }
  const pos = lecture.pos[id] || { c: 0, y: 0 };
  const c = Math.max(0, Math.min(chapitre ?? pos.c, e.chapitres.length - 1));
  const y = defil ?? (c === pos.c ? pos.y : 0);
  fermerLiseuse(true);
  const el = document.createElement("div");
  el.className = "liseuse";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Lecture : " + e.titre);
  document.body.appendChild(el);
  document.body.classList.add("en-lecture");
  liseuse = { id, c, el };
  if (!history.state || !history.state.liseuse) history.pushState({ liseuse: true }, "");
  appliquerReglages();
  audio.actif = !!ecouter;
  audio.i = ecouter && c === pos.c && Number.isInteger(pos.p) ? pos.p : 0;
  afficherChapitre(y);
  if (ecouter) jouer();
}

function appliquerReglages() {
  if (!liseuse) return;
  const r = lireLecture().reglages;
  const h = new Date().getHours(), soir = h >= 21 || h < 7;
  // « Auto le soir » : de 21 h à 7 h la liseuse passe d'elle-même en veilleuse
  liseuse.el.dataset.theme = r.auto && soir && !["nuit", "veilleuse"].includes(r.theme) ? "veilleuse" : r.theme;
  liseuse.el.style.setProperty("--taille", r.taille + "px");
  const pages = r.pages !== false;   // par défaut : on tourne les pages
  liseuse.el.classList.toggle("pagine", pages);
  if (liseuse.mesure) requestAnimationFrame(() => liseuse.mesure());
  liseuse.el.style.setProperty("--voile", String(1 - Math.min(1, Math.max(0.3, Number(r.lum) || 1))));
}

function afficherChapitre(y = 0) {
  const e = ecrits().find(x => x.id === liseuse.id);
  const ch = e.chapitres[liseuse.c], n = e.chapitres.length;
  const dernier = liseuse.c === n - 1;
  const prevus = Number(e.chapitresPrevus) || n;
  liseuse.el.innerHTML = `
    <div class="lis-voile" aria-hidden="true"></div>
    <div class="lis-barre">
      <button class="lis-btn" data-lis="fermer" aria-label="Fermer la liseuse">✕</button>
      <span class="lis-titre">${esc(e.titre)}</span>
      ${"speechSynthesis" in window ? `<button class="lis-btn" data-lis="audio" aria-label="Écouter le livre">🎧</button>` : ""}
      <button class="lis-btn" data-lis="sommaire" aria-label="Sommaire">☰</button>
      <button class="lis-btn" data-lis="reglages" aria-label="Taille et couleurs">Aa</button>
      <span class="lis-progres"><span></span></span>
    </div>
    <div class="lis-reglages" hidden>
      <div class="lis-ligne">Taille
        <button class="lis-btn" data-lis="moins" aria-label="Texte plus petit">A−</button>
        <button class="lis-btn" data-lis="plus" aria-label="Texte plus grand">A+</button></div>
      <div class="lis-ligne">Couleurs
        <button class="lis-pastille" data-lis="theme" data-t="papier" aria-label="Papier blanc"></button>
        <button class="lis-pastille" data-lis="theme" data-t="sepia" aria-label="Sépia"></button>
        <button class="lis-pastille" data-lis="theme" data-t="nuit" aria-label="Nuit"></button>
        <button class="lis-pastille" data-lis="theme" data-t="veilleuse" aria-label="Veilleuse : fond très sombre, texte ambré, sans lumière bleue"></button>
        <button class="lis-choix${lireLecture().reglages.auto ? " actif" : ""}" data-lis="auto">Auto le soir</button></div>
      <div class="lis-ligne">Lecture
        <button class="lis-choix${lireLecture().reglages.pages !== false ? " actif" : ""}" data-lis="mode" data-t="pages">Pages</button>
        <button class="lis-choix${lireLecture().reglages.pages === false ? " actif" : ""}" data-lis="mode" data-t="defil">Défilement</button></div>
      <div class="lis-ligne">Luminosité
        <input class="lis-lum" type="range" min="30" max="100" step="5" value="${Math.round(100 * (Number(lireLecture().reglages.lum) || 1))}" aria-label="Luminosité de la page"></div>
      <div class="lis-ligne">Voix <select class="lis-voix" aria-label="Voix de lecture">${optionsVoix()}</select></div>
      ${"speechSynthesis" in window ? `
      <div class="lis-ligne lis-timbre">Timbre
        ${[["grave", "Plus grave", 0.93], ["normal", "Naturel", 1], ["clair", "Plus clair", 1.07]].map(([k, t]) => `<button class="lis-choix${(lireLecture().reglages.timbre || "normal") === k ? " actif" : ""}" data-lis="timbre" data-t="${k}">${t}</button>`).join("")}
        <button class="lis-btn" data-lis="essai" aria-label="Écouter un extrait">▶︎ Essai</button></div>
      ` : ""}
    </div>
    <div class="lis-defil">
      <article class="lis-page">
        ${liseuse.c === 0 && e.couverture ? `<img class="lis-couverture" src="${esc(e.couverture)}" onerror="couvEcritKO(this)" alt="Couverture : ${esc(e.titre)}, ${esc(e.auteurs || "")}">` : ""}
        ${ch.couverture ? `<img class="lis-couverture" src="${esc(ch.couverture)}" onerror="couvEcritKO(this)" alt="Couverture : ${esc(ch.titre)}">` : ""}
        <p class="lis-surtitre">${esc(e.titre)}</p>
        <h2 class="lis-chapitre">${esc(ch.titre).replace(/\s[—–-]\s/, "<br><span>").replace(/$/, ch.titre.match(/\s[—–-]\s/) ? "</span>" : "")}</h2>
        <p class="ornement" aria-hidden="true">❦</p>
        <div class="lis-texte">${mdEnHTML(ch.texte)}</div>
        <p class="ornement" aria-hidden="true">❦</p>
        <nav class="lis-nav">
          ${liseuse.c > 0 ? `<button class="btn-sec" data-lis="prec">‹ ${esc(titreChapitreCourt(e.chapitres[liseuse.c - 1].titre))}</button>` : "<span></span>"}
          ${!dernier ? `<button class="btn" data-lis="suiv">${esc(titreChapitreCourt(e.chapitres[liseuse.c + 1].titre))} ›</button>` : ""}
        </nav>
        ${dernier && prevus > n ? `<p class="lis-fin">La suite est en cours d'écriture : ${n} chapitre${n > 1 ? "s" : ""} sur ${prevus}.</p>` : ""}
        ${dernier && prevus <= n && e.statut === "fini" ? `<p class="lis-fin">Fin.</p>` : ""}
        <p class="lis-pied">${liseuse.c + 1} / ${n}</p>
      </article>
    </div>
    <div class="lis-numpage" aria-live="off"></div>
    <div class="lecteur" ${audio.actif ? "" : "hidden"}>
      <div class="lecteur-info"><b>${esc(titreChapitreCourt(ch.titre))}</b><span class="lecteur-pos"></span></div>
      <div class="lecteur-progres"><span></span></div>
      <div class="lecteur-menu-minu" hidden>
        <span>Arrêter l'écoute dans</span>
        ${[[15, "15 min"], [30, "30 min"], [45, "45 min"], [60, "1 h"]].map(([m, t]) => `<button class="lis-choix" data-lis="minu" data-m="${m}">${t}</button>`).join("")}
        <button class="lis-choix" data-lis="minu" data-m="chapitre">Fin du chapitre</button>
        <button class="lis-choix" data-lis="minu" data-m="0">Désactiver</button>
      </div>
      <div class="lecteur-boutons">
        <button class="lis-btn" data-lis="ecran-noir" aria-label="Écran noir : la lecture continue, écran au minimum">◐</button>
        <button class="lis-btn lecteur-minuterie" data-lis="minuterie" aria-label="Minuterie : arrêter l'écoute après un temps choisi">⏲<small class="lecteur-minu"></small></button>
        <button class="lis-btn" data-lis="arriere" aria-label="Paragraphe précédent">⏮</button>
        <button class="lis-btn lecteur-play" data-lis="play" aria-label="Lecture ou pause">${audio.joue ? "⏸" : "▶"}</button>
        <button class="lis-btn" data-lis="avant" aria-label="Paragraphe suivant">⏭</button>
        <button class="lis-btn" data-lis="vitesse" aria-label="Vitesse de lecture">${String(audio.vitesse).replace(".", ",")}×</button>
      </div>
    </div>`;
  preparerAudio();
  const defil = liseuse.el.querySelector(".lis-defil");
  const page = liseuse.el.querySelector(".lis-page");
  const barreProg = liseuse.el.querySelector(".lis-progres span");
  const numPage = liseuse.el.querySelector(".lis-numpage");
  const pagine = () => !!liseuse && liseuse.el.classList.contains("pagine");
  let attente = null, W = 0;
  const nbPages = () => Math.max(1, Math.ceil((defil.scrollWidth - 2) / (W || defil.clientWidth || 1)));
  const pageCourante = () => Math.max(0, Math.min(nbPages() - 1, Math.round(defil.scrollLeft / (W || 1))));
  // mise en pages : des colonnes de la largeur du texte, une colonne = une page
  const mesure = () => {
    if (!pagine()) { page.removeAttribute("style"); numPage.textContent = ""; page.querySelectorAll(".lis-couverture").forEach(x => x.removeAttribute("style")); majProgres(); return; }
    const taille = parseFloat(getComputedStyle(liseuse.el).getPropertyValue("--taille")) || 19;
    W = defil.clientWidth;
    const H = defil.clientHeight;
    const texteW = Math.min(W - 44, taille * 34);
    const pad = Math.max(0, (W - texteW) / 2);
    page.style.cssText = `height:${H}px;padding-left:${pad}px;padding-right:${pad}px;column-width:${texteW}px;column-gap:${2 * pad}px`;
    for (const couv of page.querySelectorAll(".lis-couverture")) couv.style.cssText = `max-height:${Math.round(H * 0.58)}px;width:auto;max-width:100%`;
    // la dernière colonne n'atteint pas le bord : on élargit la page au nombre exact de pages
    page.style.width = nbPages() * W + "px";
    const r = liseuse.r || 0;
    defil.scrollLeft = Math.round(r * (nbPages() - 1)) * W;
    majProgres();
  };
  liseuse.mesure = mesure;
  const tourner = d => {
    const p = pageCourante() + d, n = nbPages();
    if (p < 0) { if (liseuse.c > 0) { arreterVoix(); liseuse.c--; audio.i = 0; afficherChapitre(1); if (audio.joue) parler(); } return; }
    if (p >= n) { const nb = (ecrits().find(x => x.id === liseuse.id)?.chapitres || []).length; if (liseuse.c < nb - 1) { arreterVoix(); liseuse.c++; audio.i = 0; afficherChapitre(0); if (audio.joue) parler(); } return; }
    defil.scrollTo({ left: p * W, behavior: "smooth" });
  };
  liseuse.tourner = tourner;
  liseuse.versPage = el => {
    const x = el.getBoundingClientRect().left - page.getBoundingClientRect().left;
    defil.scrollTo({ left: Math.max(0, Math.floor(x / W)) * W, behavior: "smooth" });
  };
  function majProgres() {
    if (!liseuse) return;   // fermée entre-temps
    let r;
    if (pagine()) {
      const n = nbPages(), p = pageCourante();
      r = n > 1 ? p / (n - 1) : 0;
      numPage.textContent = `${p + 1} / ${n}`;
    } else {
      const max = defil.scrollHeight - defil.clientHeight;
      r = max > 0 ? defil.scrollTop / max : 0;
    }
    liseuse.r = r;
    barreProg.style.width = Math.round(r * 100) + "%";
    clearTimeout(attente);
    const id = liseuse.id, c = liseuse.c;
    attente = setTimeout(() => {
      const l = lireLecture();
      l.pos[id] = Object.assign(l.pos[id] || {}, { c, y: r, d: Date.now() });
      const nb = (ecrits().find(x => x.id === id)?.chapitres || []).length;
      if (c >= nb - 1 && r >= 0.97) l.pos[id].fini = true; else delete l.pos[id].fini;
      if (l.pos[id].c !== c) delete l.pos[id].p;
      ecrireLecture(l);
    }, 300);
  }
  defil.addEventListener("scroll", () => { majProgres(); }, { passive: true });
  liseuse.r = y;
  requestAnimationFrame(() => {
    if (pagine()) mesure();
    else { defil.scrollTop = y * (defil.scrollHeight - defil.clientHeight); majProgres(); }
  });
  page.querySelectorAll("img").forEach(i => i.addEventListener("load", () => pagine() && mesure()));
  document.fonts?.ready.then(() => { if (liseuse && liseuse.el.contains(defil) && pagine()) mesure(); });
  if ("ResizeObserver" in window) new ResizeObserver(() => { if (pagine()) mesure(); }).observe(defil);
  // balayage horizontal = tourner la page
  let toucheX = null, toucheY = 0;
  defil.addEventListener("touchstart", ev => { toucheX = ev.touches[0].clientX; toucheY = ev.touches[0].clientY; }, { passive: true });
  defil.addEventListener("touchend", ev => {
    if (toucheX == null || !pagine()) return;
    const dx = ev.changedTouches[0].clientX - toucheX, dy = ev.changedTouches[0].clientY - toucheY;
    toucheX = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { liseuse.balaye = Date.now(); tourner(dx < 0 ? 1 : -1); }
  }, { passive: true });
  liseuse.el.querySelector(".lis-voix")?.addEventListener("change", ev => choisirVoix(ev.target.value));
  liseuse.el.querySelector(".lis-lum")?.addEventListener("input", ev => { const l = lireLecture(); l.reglages.lum = Number(ev.target.value) / 100; ecrireLecture(l); appliquerReglages(); });
  liseuse.el.onclick = ev => {
    const para = audio.actif && ev.target.closest(".lis-texte > *");
    if (para) { const k = audio.phrases.findIndex(x => x.el === para); if (k >= 0) { arreterVoix(); audio.i = k; jouer(); } return; }
    const b = ev.target.closest("[data-lis]");
    if (!b && pagine() && ev.target.closest(".lis-defil") && Date.now() - (liseuse.balaye || 0) > 400) {
      const z = liseuse.el.querySelector(".lis-reglages");
      if (!z.hidden) { z.hidden = true; return; }
      tourner(ev.clientX < defil.clientWidth * 0.35 ? -1 : 1);
      return;
    }
    if (!b) return;
    const l = lireLecture();
    switch (b.dataset.lis) {
      case "fermer": history.back(); return;
      case "sommaire": sommaireEcrit(e); return;
      case "reglages": { const z = liseuse.el.querySelector(".lis-reglages"); z.hidden = !z.hidden; return; }
      case "moins": l.reglages.taille = Math.max(15, l.reglages.taille - 1); ecrireLecture(l); appliquerReglages(); return;
      case "plus": l.reglages.taille = Math.min(28, l.reglages.taille + 1); ecrireLecture(l); appliquerReglages(); return;
      case "theme": l.reglages.theme = b.dataset.t; ecrireLecture(l); appliquerReglages(); return;
      case "mode": l.reglages.pages = b.dataset.t === "pages"; ecrireLecture(l); appliquerReglages();
        { const r0 = liseuse.r || 0; afficherChapitre(r0); liseuse.el.querySelector(".lis-reglages").hidden = false; } return;
      case "auto": l.reglages.auto = !l.reglages.auto; ecrireLecture(l); b.classList.toggle("actif", !!l.reglages.auto); appliquerReglages(); return;
      case "prec": arreterVoix(); liseuse.c--; audio.i = 0; afficherChapitre(0); if (audio.joue) parler(); return;
      case "suiv": arreterVoix(); liseuse.c++; audio.i = 0; afficherChapitre(0); if (audio.joue) parler(); return;
      case "audio": audio.actif = true; liseuse.el.querySelector(".lecteur").hidden = false; if (!audio.joue) jouer(); return;
      case "play": audio.joue ? pause() : jouer(); return;
      case "arriere": sauter(-1); return;
      case "avant": sauter(1); return;
      case "vitesse": { const v = [0.8, 1, 1.15, 1.3, 1.5]; audio.vitesse = v[(v.indexOf(audio.vitesse) + 1) % v.length]; l.reglages.vitesse = audio.vitesse; ecrireLecture(l); b.textContent = String(audio.vitesse).replace(".", ",") + "×"; if (audio.joue) { arreterVoix(); parler(); } return; }
      case "minuterie": { const m = liseuse.el.querySelector(".lecteur-menu-minu"); m.hidden = !m.hidden; return; }
      case "minu": regler(b.dataset.m); liseuse.el.querySelector(".lecteur-menu-minu").hidden = true; return;
      case "ecran-noir": ecranNoir(); return;
      case "timbre": l.reglages.timbre = b.dataset.t; ecrireLecture(l);
        liseuse.el.querySelectorAll('[data-lis="timbre"]').forEach(x => x.classList.toggle("actif", x === b));
        if (audio.joue) { arreterVoix(); parler(); } return;
      case "essai": essaiVoix(); return;
    }
  };
}

function fermerLiseuse(sansRendu) {
  if (!liseuse) return;
  document.querySelector(".ecran-noir")?.remove();
  maintenirEnVeille(false);
  pause();
  audio.actif = false;
  liseuse.el.remove();
  liseuse = null;
  document.body.classList.remove("en-lecture");
  if (!sansRendu) {
    // le temps que la dernière position soit notée
    setTimeout(() => { if (!liseuse && (ui.vue === "ecrits" || ui.vue === "accueil")) rendre(); }, 350);
    if (typeof planifierLecture === "function") planifierLecture();
  }
}

// Bouton « retour » d'Android : ferme la liseuse au lieu de quitter l'appli
window.addEventListener("popstate", () => { if (liseuse) fermerLiseuse(); });

/* ---------- Lecteur audio : la voix du téléphone lit le livre ---------- */
const audio = { actif: false, joue: false, i: 0, phrases: [], vitesse: (lireLecture().reglages.vitesse || 1), minuterie: null, finMinuterie: 0, finChapitre: false };

function voixFrancaises() {
  if (!("speechSynthesis" in window)) return [];
  return speechSynthesis.getVoices().filter(v => /^fr/i.test(v.lang))
    .sort((a, b) => (/fr-FR/i.test(b.lang) - /fr-FR/i.test(a.lang)) || (/google|natural|premium|enhanced/i.test(b.name) - /google|natural|premium|enhanced/i.test(a.name)));
}
if ("speechSynthesis" in window) speechSynthesis.onvoiceschanged = () => {
  const sel = liseuse && liseuse.el.querySelector(".lis-voix");
  if (sel && sel.options.length <= 1) afficherChapitre(lireLecture().pos[liseuse.id]?.y || 0);
};

// Le texte du chapitre, découpé en paragraphes (titre compris), chacun relié à son élément
function preparerAudio() {
  if (!liseuse) return;
  const titre = liseuse.el.querySelector(".lis-chapitre");
  const e = ecrits().find(x => x.id === liseuse.id);
  audio.phrases = [{ el: titre, t: titreAOral(e.chapitres[liseuse.c].titre) }]
    .concat([...liseuse.el.querySelectorAll(".lis-texte > *")].map(el => ({ el, t: el.textContent.trim() })).filter(x => x.t && x.t !== "❦"));
  audio.i = Math.min(audio.i, audio.phrases.length - 1);
  majLecteur();
}

function majLecteur() {
  if (!liseuse) return;
  const n = audio.phrases.length;
  liseuse.el.querySelectorAll(".lu-actif").forEach(e => e.classList.remove("lu-actif"));
  const cur = audio.phrases[audio.i];
  if (cur && audio.actif) cur.el.classList.add("lu-actif");
  const play = liseuse.el.querySelector(".lecteur-play");
  if (play) play.textContent = audio.joue ? "⏸" : "▶";
  const pos = liseuse.el.querySelector(".lecteur-pos");
  if (pos) pos.textContent = `Paragraphe ${audio.i + 1} / ${n}`;
  const pr = liseuse.el.querySelector(".lecteur-progres span");
  if (pr) pr.style.width = (n ? Math.round(audio.i / n * 100) : 0) + "%";
  const minu = liseuse.el.querySelector(".lecteur-minu");
  if (minu) minu.textContent = audio.finChapitre ? "fin ch." : audio.finMinuterie ? Math.max(1, Math.ceil((audio.finMinuterie - Date.now()) / 60000)) + " min" : "";
  liseuse.el.querySelector(".lecteur-minuterie")?.classList.toggle("actif", !!(audio.finChapitre || audio.finMinuterie));
}

function arreterVoix() {
  audio.jeton = (audio.jeton || 0) + 1;
  if ("speechSynthesis" in window) speechSynthesis.cancel();
}

// Les longs paragraphes sont lus phrase par phrase (Chrome coupe les énoncés trop longs)
function decouper(t, max = 220) {
  const morceaux = t.match(/[^.!?;:…]+[.!?;:…»"]*\s*/g) || [t];
  const out = [];
  for (const m of morceaux) {
    if (out.length && (out[out.length - 1] + m).length < max) out[out.length - 1] += m; else out.push(m);
  }
  return out.map(x => x.trim()).filter(Boolean);
}

function parler() {
  if (!liseuse || !audio.phrases.length) return;
  const cur = audio.phrases[audio.i];
  if (!cur) return;
  const jeton = (audio.jeton = (audio.jeton || 0) + 1);
  memoriserPosition();
  sessionMedia();
  const morceaux = decouper(cur.t);
  const voix = voixFrancaises();
  const choisie = voix.find(v => v.name === lireLecture().reglages.voix) || voix[0];
  majLecteur();
  if (liseuse && liseuse.el.classList.contains("pagine") && liseuse.versPage) liseuse.versPage(cur.el);
  else cur.el.scrollIntoView({ block: "center", behavior: "smooth" });
  const dire = k => {
    if (jeton !== audio.jeton || !audio.joue) return;
    if (k >= morceaux.length) return suivantAudio();
    const u = new SpeechSynthesisUtterance(morceaux[k]);
    u.lang = "fr-FR";
    if (choisie) u.voice = choisie;
    u.rate = audio.vitesse;
    u.pitch = TIMBRES[lireLecture().reglages.timbre] || 1;
    u.onend = () => (audio.finMinuterie && Date.now() >= audio.finMinuterie) ? finMinuterie("Bonne nuit : l'écoute s'est arrêtée.") : dire(k + 1);
    u.onerror = ev => { if (ev.error !== "interrupted" && ev.error !== "canceled") dire(k + 1); };
    speechSynthesis.speak(u);
  };
  dire(0);
}

// mémorise le paragraphe pour reprendre l'écoute plus tard
function memoriserPosition() {
  const l = lireLecture();
  l.pos[liseuse.id] = Object.assign(l.pos[liseuse.id] || {}, { c: liseuse.c, p: audio.i, d: Date.now() });
  delete l.pos[liseuse.id].fini;
  ecrireLecture(l);
}

// « Chapitre IV — Les portraits » → « Chapitre quatre. Les portraits. » (sinon la voix lit « i, v »)
const NOMBRES = ["", "premier", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf", "vingt"];
function romainEnNombre(r) {
  const v = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  let n = 0;
  for (let i = 0; i < r.length; i++) n += v[r[i]] < (v[r[i + 1]] || 0) ? -v[r[i]] : v[r[i]];
  return n;
}
function titreAOral(t) {
  return String(t).replace(/^([IVXLC]+)\.\s+/, "Chapitre $1 — ")   // « I. La ville qui riait »
    .replace(/^Chapitre\s+([IVXLC]+)\b/i, (m, r) => "Chapitre " + (NOMBRES[romainEnNombre(r.toUpperCase())] || r))
    .replace(/\s[—–-]\s/, ". ") + ".";
}

function suivantAudio() {
  if (!liseuse) return;
  if (audio.finMinuterie && Date.now() >= audio.finMinuterie) return finMinuterie();
  if (audio.i < audio.phrases.length - 1) { audio.i++; return parler(); }
  // fin du chapitre
  const e = ecrits().find(x => x.id === liseuse.id);
  if (liseuse.c >= e.chapitres.length - 1) marquerFini(liseuse.id);
  if (audio.finChapitre || liseuse.c >= e.chapitres.length - 1) return finMinuterie(liseuse.c >= e.chapitres.length - 1 ? "Fin des chapitres écrits pour l'instant." : null);
  liseuse.c++;
  audio.i = 0;
  afficherChapitre(0);
  parler();
}

function jouer() {
  if (!voixNaturelleChoisie() && !("speechSynthesis" in window)) return toast("Ce téléphone ne sait pas lire le texte à voix haute.");
  audio.actif = true;
  audio.joue = true;
  const lec = liseuse && liseuse.el.querySelector(".lecteur");
  if (lec) lec.hidden = false;
  arreterVoix();
  if (!voixNaturelleChoisie()) maintenirEnVeille(true);
  parler();
}
function pause() { audio.joue = false; arreterVoix(); maintenirEnVeille(false); majLecteur(); try { localStorage.removeItem("voixNatEnCours"); } catch { /* rien */ } }
function sauter(d) { arreterVoix(); audio.i = Math.max(0, Math.min(audio.phrases.length - 1, audio.i + d)); audio.joue ? parler() : majLecteur(); }

// Minuterie d'arrêt : 15, 30, 45 min, 1 h ou fin du chapitre. L'écoute s'arrête à la fin de la phrase en cours.
let tictac = null;
function regler(m) {
  audio.finChapitre = m === "chapitre";
  audio.finMinuterie = /^\d+$/.test(m) && +m > 0 ? Date.now() + +m * 60e3 : 0;
  clearInterval(tictac);
  if (audio.finMinuterie) tictac = setInterval(() => {
    majLecteur();
    // le temps est écoulé : on coupe à la fin du morceau de phrase en cours
    if (audio.finMinuterie && Date.now() >= audio.finMinuterie && audio.joue && "speechSynthesis" in window && !speechSynthesis.speaking) finMinuterie("Bonne nuit : l'écoute s'est arrêtée.");
  }, 15e3);
  toast(audio.finChapitre ? "L'écoute s'arrêtera à la fin du chapitre." : audio.finMinuterie ? `L'écoute s'arrêtera dans ${m >= 60 ? "1 heure" : m + " minutes"}.` : "Minuterie désactivée.");
  if ((audio.finMinuterie || audio.finChapitre) && !audio.joue) jouer();
  majLecteur();
}
function finMinuterie(message) {
  audio.finMinuterie = 0; audio.finChapitre = false; clearInterval(tictac);
  pause();
  if (message) toast(message);
}

const TIMBRES = { grave: 0.93, normal: 1, clair: 1.07 };   // écarts faibles : au-delà, la voix devient robotique
// Fait entendre la voix choisie sur une phrase du livre, sans toucher à la lecture en cours
const PHRASE_ESSAI = "Il est des terres que la mer n'a jamais tout à fait rendues aux hommes.";
async function essaiVoix() {
  const etaitEnLecture = audio.joue;
  pause();
  if (!("speechSynthesis" in window)) return;
  const voix = voixFrancaises();
  const r = lireLecture().reglages;
  const u = new SpeechSynthesisUtterance(PHRASE_ESSAI);
  u.lang = "fr-FR";
  u.voice = voix.find(v => v.name === r.voix) || voix[0] || null;
  u.rate = audio.vitesse;
  u.pitch = TIMBRES[r.timbre] || 1;
  if (etaitEnLecture) u.onend = () => jouer();
  speechSynthesis.speak(u);
}

// Toutes les voix viennent du téléphone (synthèse vocale d'Android)
const voixNaturelleChoisie = () => null;

function optionsVoix() {
  const choisie = lireLecture().reglages.voix || "";
  return `<option value=""${choisie === "" ? " selected" : ""}>Voix du téléphone (par défaut)</option>`
    + voixFrancaises().map(v => `<option value="${esc(v.name)}"${v.name === choisie ? " selected" : ""}>${esc(v.name.replace(/^(Google|Microsoft)\s*/, ""))}</option>`).join("");
}
function choisirVoix(valeur) {
  const l = lireLecture(); l.reglages.voix = valeur; ecrireLecture(l);
  if (audio.joue) { arreterVoix(); parler(); }
}

// Commandes sur l'écran verrouillé et dans la barre de notifications
function sessionMedia() {
  if (!("mediaSession" in navigator) || !liseuse) return;
  const e = ecrits().find(x => x.id === liseuse.id);
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: titreChapitreCourt(e.chapitres[liseuse.c].titre), artist: e.auteurs || "", album: e.titre });
    navigator.mediaSession.setActionHandler("play", () => jouer());
    navigator.mediaSession.setActionHandler("pause", () => pause());
    navigator.mediaSession.setActionHandler("nexttrack", () => sauter(1));
    navigator.mediaSession.setActionHandler("previoustrack", () => sauter(-1));
  } catch { /* navigateur sans ces commandes */ }
}

// Les voix naturelles ont été retirées : on libère la place qu'elles occupaient sur le téléphone
(() => {
  try {
    const l = lireLecture();
    if ((l.reglages.voix || "").startsWith("piper:")) { l.reglages.voix = ""; ecrireLecture(l); }
    localStorage.removeItem("voixNatEnCours");
    if (navigator.storage && navigator.storage.getDirectory) navigator.storage.getDirectory().then(d => d.removeEntry("piper", { recursive: true })).catch(() => {});
    if (window.caches) caches.delete("moteur-voix-v1");
  } catch { /* rien */ }
})();

/* ---------- Lecture écran éteint ----------
   Android met en pause une page qui ne joue aucun son quand l'écran s'éteint, et la voix du
   téléphone s'arrête avec elle. On joue donc en boucle un son silencieux : Chrome considère
   que de la musique est en cours, garde la page éveillée et affiche les commandes sur l'écran
   verrouillé. */
let silence = null;
function sonSilencieux() {
  // 1 seconde de silence, WAV 8 kHz mono 16 bits
  const n = 8000, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const txt = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  txt(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); txt(8, "WAVE"); txt(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true);
  v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); txt(36, "data"); v.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}
// Android coupe la voix du téléphone quand l'écran se met en veille : on garde l'écran allumé
// pendant l'écoute (verrou d'écran), et le mode « écran noir » le rend presque invisible.
let verrouEcran = null;
async function garderEcranAllume(actif) {
  try {
    if (actif && "wakeLock" in navigator && !verrouEcran) {
      verrouEcran = await navigator.wakeLock.request("screen");
      verrouEcran.addEventListener("release", () => { verrouEcran = null; });
    } else if (!actif && verrouEcran) { await verrouEcran.release(); verrouEcran = null; }
  } catch { /* refusé (batterie faible…) : sans gravité */ }
}
function ecranNoir() {
  if (!audio.joue) jouer();
  const v = document.createElement("div");
  v.className = "ecran-noir";
  v.innerHTML = `<p>La lecture continue.<br>Touche deux fois l'écran pour revenir.</p>`;
  document.body.appendChild(v);
  let dernier = 0;
  v.addEventListener("click", () => {
    const t = Date.now();
    if (t - dernier < 450) v.remove();
    dernier = t;
    v.classList.add("ecran-noir-indice");
    setTimeout(() => v.classList.remove("ecran-noir-indice"), 1500);
  });
}

function maintenirEnVeille(actif) {
  garderEcranAllume(actif);
  try {
    if (actif) {
      if (!silence) { silence = new Audio(sonSilencieux()); silence.loop = true; silence.volume = 0.01; }
      silence.play().catch(() => { /* lecture automatique refusée : sans gravité */ });
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
    } else if (silence) {
      silence.pause();
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
    }
  } catch { /* navigateur sans audio */ }
}
// Au retour à l'écran : si la voix s'est tue en route, on reprend le paragraphe en cours
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && audio.joue) garderEcranAllume(true);
  if (document.visibilityState === "visible" && audio.joue && !voixNaturelleChoisie()
      && "speechSynthesis" in window && !speechSynthesis.speaking && !speechSynthesis.pending) {
    arreterVoix(); parler();
  }
});
