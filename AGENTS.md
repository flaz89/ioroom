# ioroom

App web 3D per arredare ambienti dal browser: catalogo mobili, materiali, pianta disegnata (muri, porte, finestre, tetto), su schermo (desktop / telefono), in VR (visore) e in AR. Stanze condivise tra dispositivi con presenza, voce e dispositivi IoT reali.

Questo file è la MAPPA: comandi, struttura, convenzioni trasversali. Il dettaglio di ogni funzione (decisioni di Flavio, perché, file, casi limite) sta in `docs/`: leggi il doc della zona che tocchi PRIMA di modificarla e aggiornalo DOPO. Qui si aggiunge solo ciò che vale per tutto il progetto.

## Stack
- React 19 + Vite 8, JavaScript (niente TypeScript), CSS separato per componente.
- Three.js r186: **WebGPURenderer** su schermo quando disponibile, **WebGLRenderer** in VR/AR (WebXR non supporta WebGPU) e come fallback.
- @react-three/fiber, drei, @react-three/xr, @react-three/handle; Zustand a slices.
- Stanze condivise: Yjs + Cloudflare Worker / Durable Objects (`server/`); file (materiali, modelli, piante) su R2.
- Deploy: Vercel (app), Cloudflare (server).

## Comandi
```bash
npm run dev          # Vite + HTTPS (visore sulla rete locale)
npm run dev:http     # Vite in http: per il browser integrato (il certificato https viene rifiutato)
npm run build | lint | preview
npm run deploy       # Vercel
npm run sync:dev     # server stanze in locale (wrangler dev, localhost:8787)
npm run sync:deploy  # server stanze su Cloudflare
npm run check       # tutti i check dei moduli puri (src/**/*.check.mjs, server/src/**), ~4 s
node <percorso>.check.mjs   # un solo check
node server/api.check.mjs   # check API (con wrangler dev e ADMIN_TOKEN=test in server/.dev.vars)
```
Configurazione: `VITE_SYNC_HOST` (vedi `.env.example`, anche su Vercel); vuota = solo modalità locale.

## Struttura
```
src/
  App.jsx                UI (barre, pannelli) + Scene
  components/scene/      Canvas e tutto ciò che è 3D
    Scene.jsx            Canvas, scelta renderer, controlli camera
    level/               Level, Board (1:1 / plastico), oggetti (SingleObject), luci LED
    level/room/          stanza dalla pianta: geometria, porte/finestre, AO e luce LED precalcolate
    controls/            camera, drag sulle superfici, camminata, gizmo (copia di PivotControls)
    xr-ui/               polso, pannelli VR, gesti (cancellazione, teletrasporto, rotazione)
    sun/ notes/ measure/ presence/ perf/ helpers/
  components/ui/         pannelli DOM (catalogo, materiali, computo, scheda oggetto, …)
  components/builder/    editor della pianta 2D (PlanView2D) e pannelli del Builder
  store/slices/          stato Zustand per dominio
  sync/                  stanza Yjs, presenza, voce, undo (history.js)
  plan/                  modello della pianta (puro): planModel.js riesporta walls, openings, underlay,
                         floors, roof, roofOpenings (geom = vettori); import DXF/PDF
  models/                catalogo mobili, caricamento GLB, pezzi procedurali (placca, LED)
  materials/             libreria materiali, prezzi, computo
  wiring/ iot/           linee elettriche virtuali, comandi ai dispositivi veri
  xr/                    xrStore, enterXR, origine XR
server/src/              Worker: stanze (Room), registro, API materiali / modelli / piante / IoT
scripts/                 seed del DB, controllo GLB, script Blender
docs/                    dettaglio per funzione (sotto) e piani (docs/plans/)
```

## Dove leggere i dettagli
| Doc | Contenuto |
|---|---|
| `docs/stanze-condivise.md` | server, presenza, battito, assenza, una connessione per dispositivo, accesso admin, condivisione |
| `docs/chat-vocale.md` | WebRTC mesh, TURN, chi parla, audio spaziale in XR |
| `docs/iot.md` | centralino nel Durable Object, Shelly, API dei comandi |
| `docs/impianto-elettrico-led.md` | ruoli luce / interruttore, placca, strisce LED, linee, luce LED precalcolata e sonde in XR |
| `docs/sole-luce-pannelli.md` | sole, cielo VR, luce in XR, framebuffer XR, bussola, regole dei pannelli |
| `docs/note.md` | post-it su schermo e in VR |
| `docs/materiali.md` | libreria su R2, upload, batching delle facce, AO precalcolata, rotazione / offset texture, computo |
| `docs/catalogo-mobili.md` | API modelli, GLB, varianti, parti mobili, specchiatura, famiglie, catalogo VR, trascinamento |
| `docs/pianta.md` | camera 3D, modello della pianta, pavimenti, geometria, muri assistiti, editor 2D |
| `docs/porte-finestre.md` | aperture nei dati, editor, 3D parametrico, tipi, materiali e maniglie |
| `docs/pianta-sfondo.md` | immagine / PDF / DXF di sfondo, calibrazione, agganci |
| `docs/tetto.md` | fori nel tetto, controsoffitto, abbaini, parapetto |
| `docs/modalita-tour-undo.md` | Builder / Designer / Tour, prima e terza persona, piantina, player start, undo |
| `docs/righello.md` | misure su schermo, in VR e in pianta |
| `docs/oggetti-interazioni.md` | drag sulle superfici, snap, selezione multipla e copia, tabletop, gesti XR, teletrasporto |

## Convenzioni
- **Logica pura + check**: la matematica (pianta, geometria, drag, prezzi, …) sta in moduli senza React con un `<nome>.check.mjs` accanto (`node` lo esegue, asserzioni semplici). Un nuovo caso = una riga nel check. `npm run check` prima di dire che un refactoring è finito.
- **Commenti in inglese, documentazione in italiano.**
- **Store di debug**: in sviluppo lo store è `ioroom` nella console (`store/appStore.js`); `copy(JSON.stringify(ioroom.getState().plan))` copia la pianta per riprodurre un problema in un check.
- **Componenti funzionali React** con JSX (nessun TypeScript, solo JSDoc implicito).
- **Stile CSS separato** per ogni componente (modulare, senza CSS-in-JS).
- **Design token** (`src/tokens.css`, caricato per primo in `main.jsx`): colori (arancione `--accent` / `--accent-light` con le varianti `-rgb` per la trasparenza: `rgba(var(--accent-rgb), 0.3)`), vetro (`--glass-gradient`, `--glass-blur`, `--shadow-panel`), bordi `--line-1..4`, raggi `--radius-*`, font `--font`. Nel CSS dei componenti si usano le variabili, non i valori; un valore nuovo che si ripete diventa un token. Testo e velature passano da `--text` / `--fg-rgb` (bianco sul tema scuro), fondi da `--bg-rgb`, `--surface-rgb`, `--shade-rgb`, ombre da `--shadow-rgb`, sfondo della scena `--scene-bg`, griglia 3D `--grid-cell` / `--grid-section` (letti da `SceneGrid.jsx`). Temi: `:root` = scuro (default, glassmorphism); `html[data-theme="warm"]` = chiaro caldo. Scelta per dispositivo con il piccolo interruttore nel gruppo Settings (`LeftToolBar.jsx`, store `theme` / `toggleTheme` in `panelSlice.js`, localStorage `ioroom.theme`); default blu (12/12, decisione di Flavio). Canvas e 3D (VR, three) hanno ancora i colori nel JS.
- **Zustand con slices** per lo stato globale: ogni slice gestisce un dominio (griglia, impostazioni, oggetti).
- **XR support**: il progetto supporta tre modalità — flatscreen, VR immersivo, AR immersivo — con logica condizionale nei componenti.
- **Nessun routing**: applicazione single-page.
- **Entrata in XR**: `enterXR` chiude il pannello aperto su schermo (`closePanel`, 17/11): il menu "+" aperto prima di entrare in VR restava `openPanel 'objects'`, il catalogo VR si posizionava fuori vista e, essendo aperto, bloccava il teletrasporto.
- **Renderer**: il `<Canvas>` ha `key={backend}` e viene rimontato quando cambia backend. Si entra in XR solo tramite `enterXR(mode)` (src/xr/xrStore.js), mai chiamando direttamente `xrStore.enterVR/AR`.
- **Rendering on-demand** (schermo piatto, `frameloop 'demand'`, `scene/perf/FrameDriver.jsx`): si disegna solo per 1,5 s dopo un cambiamento: pressione, trascinamento (movimento CON un tasto premuto), rotella, tastiera, resize, cambio dello store, `wakeRender()` (`perf/renderWake.js`, presenze visibili degli altri) o un frame chiesto da altri (render React, controlli camera). Un `pointermove` senza tasti NON sveglia il rendering (28/11): sul Quest il raggio della mano trema sul pannello del browser e ridisegnava di continuo SSGI / TRAA → pannello con glitch (colonne di pixel, fuxia / giallo) e passthrough a scatti. Un hover che cambia la scena deve passare da React (stato → props) o chiamare `wakeRender()`. Sul Quest 2 restano scatti solo quando la scena cambia davvero (hover di un mobile, puntatori degli altri): accettato, il visore si usa soprattutto in immersivo (decisione di Flavio: niente qualità Low forzata sul Quest).
- **Compatibilità WebGPU**: niente `ShaderMaterial`/GLSL custom (es. drei `Grid`, `Outlines`, `Line`/`PivotControls`, `r3f-perf`) nel percorso WebGPU: usare materiali built-in o TSL/NodeMaterial.
- **Eventi**: il Canvas usa `events={noEvents}` + `<PointerEvents batchEvents={false} />` (pmndrs): un solo sistema di eventi per mouse, touch, controller e mani. Attenzione: se un oggetto ha listener three.js (`addEventListener`, es. quelli di `useHandle`), pmndrs ignora i suoi handler R3F (`onPointerDown`...) per quello stesso evento. Per i puntatori mouse `e.ray` non segue il cursore: usare `getPointerRay(e)` (`controls/pointerRay.js`).
- **Pulsanti VR**: filtro `acceptsPointer` in `VRButton.jsx`: con le mani solo il puntatore touch del dito (raggio e grab esclusi), con i controller il raggio.
