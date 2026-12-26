/* ============================================================
   Service Worker — Ma Bibliothèque
   Rend l'appli installable et utilisable hors ligne.
   Fichiers de l'appli : cache d'abord, rafraîchis en arrière-plan.
   Incrémente CACHE_VERSION à chaque changement des fichiers.
   ============================================================ */
const CACHE_VERSION = "v102";
const CACHE_NAME = "ma-bibliotheque-" + CACHE_VERSION;
// Les images ont leur propre cache, gardé d'une version à l'autre : une mise à jour
// ne télécharge que les nouvelles.
const CACHE_IMAGES = "images-v1";
const estImage = f => /\.(jpe?g|png)$/i.test(f);
const FICHIERS = [
  "./", "./index.html", "./manifest.json", "./css/style.css",
  "./js/app.js", "./js/sync.js", "./js/couvertures.js", "./js/outils.js", "./js/ecrits.js", "./img/reserve/salle-aux-cranes.jpg", "./icon-192.png", "./icon-512.png", "./img/accueil.jpg", "./img/audible.jpg", "./img/autres.jpg", "./img/envies.jpg", "./img/idees.jpg", "./img/reglages.jpg", "./img/fantasy.jpg", "./img/sf.jpg", "./img/ecrits/kerlaouen.jpg", "./img/ecrits/reliques-1-v2.jpg", "./img/ecrits/cloche-nevet.jpg", "./img/ecrits/reliques-2-v2.jpg", "./img/ecrits/reliques-3-v2.jpg", "./img/ecrits/comptes-is.jpg", "./img/ecrits/noyee-monts.jpg", "./img/ecrits/reliques-4-v2.jpg", "./img/ecrits/dos-kerlaouen.jpg", "./img/ecrits/dos-reliques-1-fresque3.jpg", "./img/ecrits/dos-noyee-monts.jpg", "./img/ecrits/dos-reliques-2-fresque3.jpg", "./img/ecrits/dos-cloche-nevet.jpg", "./img/ecrits/dos-reliques-3-fresque3.jpg", "./img/ecrits/dos-comptes-is.jpg", "./img/ecrits/dos-reliques-4-fresque3.jpg", "./img/ecrits/veilleurs-1-t.jpg", "./img/ecrits/dos-veilleurs-1-f.jpg", "./img/ecrits/veilleurs-2-t.jpg", "./img/ecrits/dos-veilleurs-2-f.jpg", "./img/ecrits/stele-1.jpg", "./img/ecrits/epee-1.jpg", "./img/ecrits/dos-epee-1-p.jpg", "./img/ecrits/geant-2.jpg", "./img/ecrits/dos-geant-2-p.jpg", "./img/ecrits/table-ronde-3.jpg", "./img/ecrits/dos-table-ronde-3-p.jpg", "./img/ecrits/badon-4.jpg", "./img/ecrits/dos-badon-4-p.jpg", "./img/ecrits/avalon-5.jpg", "./img/ecrits/dos-avalon-5-p.jpg", "./img/ecrits/croix-1.jpg", "./img/ecrits/mot-pour-mot-1.jpg", "./img/ecrits/le-transfert.jpg", "./img/ecrits/dernier-nom-1.jpg", "./img/ecrits/terre-garde-1.jpg", "./img/ecrits/dos-terre-garde-1-c.jpg", "./img/ecrits/dos-mot-pour-mot-1-p.jpg", "./img/ecrits/dos-dernier-nom-1-d.jpg", "./img/ecrits/jaccepte-1-v2.jpg", "./img/ecrits/dos-jaccepte-1-p.jpg", "./img/ecrits/dispense-1-t.jpg", "./img/ecrits/dos-dispense-1-h.jpg", "./img/ecrits/dos-stele-1-d.jpg", "./img/ecrits/veilleurs-7-t.jpg", "./img/ecrits/dos-veilleurs-7-f.jpg", "./img/ecrits/veilleurs-6.jpg", "./img/ecrits/dos-veilleurs-6-f.jpg", "./img/ecrits/veilleurs-5-t.jpg", "./img/ecrits/dos-veilleurs-5-f.jpg", "./img/ecrits/veilleurs-4-t.jpg", "./img/ecrits/dos-veilleurs-4-f.jpg", "./img/ecrits/veilleurs-3-t.jpg", "./img/ecrits/dos-veilleurs-3-f.jpg", "./img/ecrits/dos-croix-1-d.jpg", "./img/ecrits/mot-pour-mot-2.jpg", "./img/ecrits/dos-mot-pour-mot-2-p.jpg", "./img/ecrits/mot-pour-mot-3.jpg", "./img/ecrits/dos-mot-pour-mot-3-p.jpg", "./img/ecrits/mot-pour-mot-4-v2.jpg", "./img/ecrits/dos-mot-pour-mot-4-p.jpg", "./img/ecrits/jaccepte-2.jpg", "./img/ecrits/dos-jaccepte-2-p.jpg", "./img/ecrits/jaccepte-3.jpg", "./img/ecrits/dos-jaccepte-3-p.jpg", "./img/ecrits/jaccepte-4.jpg", "./img/ecrits/dos-jaccepte-4-p.jpg", "./img/ecrits/jaccepte-5-v2.jpg", "./img/ecrits/dos-jaccepte-5-p.jpg", "./img/ecrits/royaumes-1.jpg", "./img/ecrits/dos-royaumes-1-p.jpg", "./img/ecrits/royaumes-2.jpg", "./img/ecrits/dos-royaumes-2-p.jpg", "./img/ecrits/royaumes-3.jpg", "./img/ecrits/dos-royaumes-3-p.jpg", "./img/ecrits/royaumes-4-v3.jpg", "./img/ecrits/dos-royaumes-4-p.jpg", "./img/ecrits/paraphe-2-t.jpg", "./img/ecrits/dos-paraphe-2-h.jpg", "./img/ecrits/echeance-3-t.jpg", "./img/ecrits/dos-echeance-3-h.jpg"
];

self.addEventListener("install", event => {
  // cache: "reload" : on contourne le cache HTTP du navigateur pour ne jamais
  // mélanger des fichiers de deux versions différentes
  event.waitUntil(Promise.all([
    caches.open(CACHE_NAME).then(cache => cache.addAll(FICHIERS.filter(f => !estImage(f)).map(f => new Request(f, { cache: "reload" })))),
    // une image qui manque ne bloque pas la mise à jour
    caches.open(CACHE_IMAGES).then(cache => Promise.all(FICHIERS.filter(estImage).map(f =>
      cache.match(f).then(deja => deja || cache.add(f)).catch(() => {}))))
  ]));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(noms => Promise.all(
    noms.filter(n => n.startsWith("ma-bibliotheque-") && n !== CACHE_NAME).map(n => caches.delete(n))
  )));
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.hostname === "api.github.com") return;            // synchronisation : jamais en cache
  if (url.hostname === "www.googleapis.com" || url.pathname === "/search.json") return;   // recherche de couvertures : réseau seul
  // images de couverture : cache à part, gardé d'une version à l'autre
  if (req.destination === "image" && url.origin !== self.location.origin) {
    event.respondWith(caches.open("couvertures-v1").then(c => c.match(req).then(enCache => enCache || fetch(req).then(rep => {
      if (rep && (rep.ok || rep.type === "opaque")) c.put(req, rep.clone());
      return rep;
    }))));
    return;
  }
  if (url.origin === self.location.origin && url.pathname.endsWith("/version.json")) return;
  if (url.origin === self.location.origin) {
    event.respondWith(caches.match(req).then(enCache => {
      const reseau = fetch(req).then(rep => {
        if (rep && rep.ok) { const copie = rep.clone(); caches.open(estImage(url.pathname) ? CACHE_IMAGES : CACHE_NAME).then(c => c.put(req, copie)); }
        return rep;
      }).catch(() => enCache);
      return enCache || reseau;
    }));
  } else {
    event.respondWith(fetch(req).then(rep => {
      if (rep && (rep.ok || rep.type === "opaque")) { const copie = rep.clone(); caches.open(CACHE_NAME).then(c => c.put(req, copie)); }
      return rep;
    }).catch(() => caches.match(req)));
  }
});
