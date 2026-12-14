---
title: Rendering del Tour con luce precalcolata path-traced - Plan
type: feat
date: 2026-12-14
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
---

# Rendering del Tour con luce precalcolata path-traced - Plan

## Goal Capsule

- **Objective:** nel Tour, su un computer desktop, il tasto "Rendering" mostra la stanza con una luce globale di qualità "archviz" (rimbalzi morbidi, ombre di contatto, LED che illuminano le pareti) senza la grana dell'SSGI e con fps alti, più alti di oggi con il preset Ultra.
- **Means:** bake path-traced della luce in una lightmap unica per stanza e mobili (atlas `uv2` srotolato nel browser), calcolato nel browser su GPU, salvato nella stanza condivisa con una firma (KTD1, KTD2, KTD5).
- **Authority:** Requirements (R) per il comportamento; Key Technical Decisions (KTD) per il meccanismo; le unità non cambiano né R né KTD.
- **Stop conditions:** fermarsi e chiedere a Flavio se lo spike U1 boccia sia il motore GPU sia il fallback CPU, se il bake di una stanza tipo supera di molto i tempi di Success Criteria, o se serve cambiare il comportamento del realtime in Designer o in VR.
- **Execution profile:** piccoli passi, un'unità alla volta; Flavio committa da solo. Commenti nel codice in inglese, documentazione in italiano.

## Product Contract

### Summary

Il tasto "Rendering" del Tour smette di forzare il realtime Ultra. Diventa l'interruttore di una luce precalcolata: se la stanza ha un bake valido lo usa; altrimenti offre di calcolarlo, con barra di avanzamento e annulla. Il bake copre sole (cielo e rimbalzi), LED accesi e rimbalzi tra le superfici. Pareti, pavimenti, soffitti, tetto e mobili ricevono tutti una lightmap, in un unico atlas. Il bake è salvato nella stanza: un altro dispositivo con la stessa stanza lo scarica invece di ricalcolarlo.

### Problem Frame

Il realtime (SSGI + denoise) dà una GI plausibile ma rumorosa, e al massimo della qualità abbassa molto gli fps sul Mac. Il riferimento di resa (Afterlight) ottiene la sua pulizia con un bake offline path-traced: 768 campioni, 5 rimbalzi, lightmap + volume di irradianza + AO di contatto, e una firma della geometria che fa ripiegare sulla luce diretta se la scena cambia. In ioroom la stanza cambia di continuo, quindi il bake va calcolato nel browser e saputo invalidare. Il Tour è ciò che il cliente vede nel 90% dei casi: è lì che la qualità conta.

### Key Decisions

- **Il realtime resta per Designer, schermo e VR.** Il bake è solo un'opzione del Tour. Governs R1, R9. (session-settled: user-directed — chosen over sostituire l'SSGI ovunque: la VR e l'editing devono restare dal vivo)
- **Rendering solo su desktop flatscreen con WebGPU.** Governs R1. (session-settled: user-directed — chosen over mostrarlo anche su mobile e in VR: prima si prova sul desktop)
- **Lightmap su tutto, mobili compresi.** Governs R3, R4. (session-settled: user-directed — chosen over sonde per i mobili: lo spike U1 ha mostrato che lo srotolamento UV automatico nel browser costa ~3 s per tutta la casa, e un mobile spostato invalida comunque il bake tramite la firma)
- **Bake condiviso nella stanza, calcolato solo da un desktop.** Governs R6, R7, R8. (session-settled: user-approved — chosen over bake locale a ogni dispositivo e calcolo sul visore: il Quest 2 è troppo lento)

### Requirements

**Tasto e stati**

- R1. Il tasto "Rendering" compare solo nel Tour, su desktop (puntatore fine, larghezza ≥ 768 px) con backend WebGPU; uscire dal Tour lo spegne (già così oggi).
- R2. Con Rendering acceso la stanza ha uno di quattro stati: senza bake, in calcolo, pronto, scaduto. Solo "pronto" mostra la luce precalcolata; negli altri resta il realtime del preset scelto dall'utente (non più Ultra forzato).

**Qualità del bake**

- R3. Pareti, pavimenti, soffitti, tetto e controsoffitto ricevono la luce precalcolata: cielo e sole che entrano dalle aperture, LED accesi, almeno 3 rimbalzi colorati dai materiali, ombre dei mobili sulle superfici.
- R4. I mobili ricevono la luce precalcolata dalla loro lightmap, con le ombre di contatto tra un mobile e l'altro; la luce diretta del sole e le sue ombre restano realtime.
- R5. Il calcolo non blocca la pagina: avanza a blocchi per frame, mostra la percentuale e si può annullare.

**Condivisione e validità**

- R6. Il bake finito viene salvato con la stanza (file su R2, riferimento nel documento Yjs) con la firma della scena da cui è nato.
- R7. Un dispositivo che entra in Rendering confronta la firma della stanza attuale con quella salvata: uguale → scarica e mostra il bake senza calcolare; diversa → stato "scaduto".
- R8. Il calcolo parte solo su desktop. Un dispositivo che non può calcolare e non trova un bake valido resta in realtime.
- R9. Designer, Builder e VR non cambiano comportamento né prestazioni.

### Acceptance Examples

- AE1. Covers R2, R7. Il Mac sposta un divano dopo il bake. Lo stato diventa "scaduto"; la stanza torna al realtime e il tasto offre "Ricalcola".
- AE2. Covers R6, R7. Il Mac calcola il bake. Un secondo browser sulla stessa stanza, senza modifiche, entra in Tour → Rendering e vede la luce precalcolata in pochi secondi, senza barra di calcolo.
- AE3. Covers R5. A metà calcolo l'utente preme Annulla, o cambia l'ora del sole: il calcolo si ferma, nessun bake parziale viene salvato.
- AE4. Covers R2. Rendering acceso senza bake: la scena resta al preset dell'utente (es. Medium), non va in Ultra.

### Success Criteria

- Con il bake pronto, sul Mac di Flavio gli fps del Tour sono almeno quelli del preset realtime di default, e la GI non ha grana visibile da fermi.
- Il bake di una stanza tipo (un livello, 4-6 ambienti, ~20 mobili) alla qualità di default finisce entro circa 2 minuti su un Mac M-series. Valore da calibrare in U1.
- Confronto a occhio con Afterlight e con il realtime: Flavio giudica la resa del Tour migliore del realtime Ultra.

### Scope Boundaries

- Fuori ora, da fare dopo: usare il bake in VR (il formato lo permette, KTD6), avviso in VR "Rendering da calcolare su un computer", riflessi speculari precalcolati, path tracing progressivo a camera ferma per immagini statiche, calcolo del bake sul server.
- Fuori sempre: cambiare il realtime di Designer o della VR per far posto al bake.

## Planning Contract

### Key Technical Decisions

- KTD1. **Motore: path tracer WebGPU, scelto dopo uno spike (U1, esito positivo: vedi Appendix).** Candidato principale: il path tracer WebGPU di three-gpu-pathtracer (v0.0.31, 9/12/2026), che ha il bake di lightmap e AO nella PR #937 (bozza, non ancora unita): `UVMapCamera` fa partire i raggi dai texel dell'atlas, `LightmapShadingModel` raccoglie l'irradianza. Lo srotolamento usa il loro `UVUnwrapper` (xatlas) su tutta la scena (KTD3). Fallback se lo spike boccia: estendere il baker a worker esistente (bakeAo.js / bakeLed.js, BVH, Hammersley) a un path tracer CPU con rimbalzi, più lento ma già collaudato. Scartato three-gpu-baker (Hoodgail): r186 e TSL, ma 6 commit e 3 stelle. (session-settled: user-approved — chosen over il baker CPU come prima scelta: il GPU è molto più veloce e vede i mobili. La proposta originale di un contesto WebGL nascosto non serve più: il bake esiste nel percorso WebGPU.)
- KTD2. **Cosa contiene la lightmap: la luce indiretta più il cielo e i LED; il sole diretto resta realtime.** La shadow map del sole dà ombre nette dei mobili e del controsoffitto. La lightmap va nel `lightMap` dei materiali di stanza e mobili, letta da `uv2` (KTD3). L'AO precalcolata della stanza resta, il bake la include già: in "pronto" l'`aoMap` si spegne per non scurire due volte.
- KTD3. **Atlas: uno solo per stanza e mobili, srotolato con xatlas nel browser su un nuovo canale `uv2`.** `uv1` resta all'AO e alla luce LED della stanza (aoAtlas.js, XR), che non cambiano. Ogni istanza di mobile ha la sua copia della geometria con il suo `uv2`: due sedie uguali occupano due zone dell'atlas. I materiali restano condivisi: la texture è una sola e la zona la sceglie la geometria. Default 1024², opzione 2048²; RGBA half float. Bordi e cuciture con `GutterFillGenerator` e `SeamStitchGenerator` dell'esempio della PR.
- KTD4. **Il file del bake contiene anche le `uv2`.** Lo srotolamento dipende dalla geometria: chi scarica il bake (U7) deve usare le stesse `uv2` di chi l'ha calcolato. Le `uv2` di ogni mesh (per chiave stabile: superficie della stanza, id dell'oggetto + indice della mesh) viaggiano nel file, non si ricalcolano. In VR (WebGL) `lightMap` + `uv2` funzionano con i materiali standard, senza patch.
- KTD5. **Firma della scena: hash di ciò che cambia la luce.** Livello della pianta (muri, aperture, tetto, pavimenti), materiali delle superfici, mobili (modello, variante, posizione, rotazione, scala, materiali), LED (accesi, colore, intensità), sole (data, ora, orientamento), qualità del bake. Modulo puro con check. Non entrano camera, presenze, note, misure.
- KTD6. **Salvataggio: un file binario su R2 per bake, nel documento Yjs solo `{ signature, url, date }` per livello.** Lightmap e volume in un solo file compresso (gzip, come `volume.bin.gz` di Afterlight). Route `/api/bakes` e `/files/bakes/` sul modello di underlays.js: file immutabili, cache di un anno, chiavi usate dalla pulizia dello storage. Mai i dati del bake dentro Yjs (troppo grandi per il documento condiviso).
- KTD7. **Il preset del tasto Rendering cambia.** `RENDERING_VALUES` (settingSlice.js) non forza più Ultra: in "pronto" spegne SSGI e denoise (la GI viene dal bake) e lascia SSR, TRAA e DPR alto; negli altri stati usa le impostazioni dell'utente (R2).

### High-Level Technical Design

Stati del Rendering per la stanza corrente:

```mermaid
stateDiagram-v2
    [*] --> SenzaBake: Rendering acceso
    SenzaBake --> Pronto: bake salvato con firma uguale (download)
    SenzaBake --> InCalcolo: Calcola (solo desktop)
    InCalcolo --> Pronto: finito, salvato su R2
    InCalcolo --> SenzaBake: Annulla o la scena cambia
    Pronto --> Scaduto: la firma della scena cambia
    Scaduto --> InCalcolo: Ricalcola (solo desktop)
    Scaduto --> Pronto: la scena torna com'era (firma uguale)
    Pronto --> [*]: Rendering spento / uscita dal Tour
```

Flusso dei dati del bake:

```mermaid
flowchart LR
    A[pianta + materiali + mobili + LED + sole] --> F[firma KTD5]
    A --> S[scena del bake: stanza + mobili, uv2 da xatlas KTD3]
    S --> P[path tracer WebGPU KTD1]
    P --> L[lightmap atlas uv2 KTD3]
    L --> D[denoise + bordi]
    D --> Z[file .bin.gz su R2 KTD6: lightmap + uv2 KTD4]
    Z --> Y[Yjs: signature, url, date]
    Z --> R[materiali stanza e mobili: lightMap su uv2]
```

### Assumptions

- Il path tracer WebGPU di three-gpu-pathtracer (ramo della PR) chiede three ≥ 0.187 e three-mesh-bvh ≥ 0.10 (nel progetto 0.186.1 e 0.8.3). Su una copia del progetto, con l'aggiornamento, `npm run check` e la build passano; il comportamento dell'app in esecuzione (PostEffects, toppa del leak, drag, XR) va provato come primo passo dell'implementazione.
- Il bake della PR #937 non è nel pacchetto pubblicato: si prende da un commit fissato o si copiano i pezzi (`UVMapCamera`, `LightmapShadingModel`) con la loro licenza MIT.
- Il vetro (MeshPhysicalMaterial trasmissivo) va trattato come trasparente al sole e al cielo; la PR segnala un problema di oggetti trattati come trasparenti al primo rimbalzo. Da verificare in U1.

### Sequencing

U1 fatto (go). Primo passo dell'implementazione: aggiornare three a 0.187 e three-mesh-bvh a 0.10 e provare l'app (Assumptions). U2 (firma) è indipendente. Poi U4 → U3 → U5 → U6; U7 dopo U5; U8 alla fine.

## Implementation Units

### U1. Spike del motore di bake

**Goal:** sapere se il path tracer WebGPU di three-gpu-pathtracer cuoce la nostra stanza sull'atlas `uv1`, in quanto tempo e con che resa.

**Requirements:** R3, R5; KTD1.

**Dependencies:** nessuna.

**Files:** pagina di prova temporanea fuori da `src/` (es. `test/bake-spike/`), `package.json` solo se la prova va bene.

**Approach:**
1. Installare three-gpu-pathtracer (commit della PR #937) e three-mesh-bvh compatibile in un ramo di prova.
2. Esportare la stanza di una scena vera (`ioroom.getState()`, roomFaces con `uv1` di aoAtlas.js) più due o tre mobili.
3. Cuocere la lightmap a 128 / 512 campioni e 3 / 5 rimbalzi; misurare tempo, memoria, artefatti sui bordi delle chart.
4. Provare `npm run check` e drag / bake AO con three-mesh-bvh aggiornato.
5. Esito scritto in fondo a questo piano: motore scelto, valori di default, tempi.

**Execution note:** è uno spike: il codice della prova si butta; restano solo l'esito e le scelte.

**Test scenarios:**
- Stanza vuota con sole da una finestra: la macchia di sole e il rimbalzo sul soffitto sono nella lightmap.
- Stanza con un mobile davanti a un muro: l'ombra morbida del mobile è sul muro.
- Striscia LED accesa: le pareti vicine sono illuminate (emissivo o luce rettangolare).

**Verification:** una decisione go / no-go con numeri; se no-go, il fallback CPU di KTD1 diventa la base delle unità seguenti.

### U2. Firma della scena

**Goal:** una funzione pura che dà la stessa firma per la stessa luce e una diversa appena cambia qualcosa che conta.

**Requirements:** R6, R7; KTD5.

**Dependencies:** nessuna.

**Files:** `src/components/scene/bake/bakeSignature.js` (nuovo), `src/components/scene/bake/bakeSignature.check.mjs` (nuovo).

**Approach:** serializzare in ordine stabile solo i campi di KTD5 (chiavi ordinate, numeri arrotondati al mm e al decimo di grado), poi un hash corto (FNV-1a o `crypto.subtle` SHA-256).

**Patterns to follow:** moduli puri con check accanto (AGENTS.md, Convenzioni).

**Test scenarios:**
- Stessa stanza con oggetti in ordine diverso nello store → stessa firma.
- Mobile spostato di 1 cm → firma diversa.
- Camera spostata, nota aggiunta, presenza di un altro utente → stessa firma.
- LED spento / acceso, colore del LED cambiato → firma diversa.
- Ora del sole cambiata → firma diversa.

**Verification:** `node src/components/scene/bake/bakeSignature.check.mjs` passa.

### U3. Bake della lightmap di stanza e mobili

**Goal:** dato lo stato della scena, produrre la lightmap RGBA half di stanza e mobili sull'atlas `uv2`, a blocchi, annullabile.

**Requirements:** R3, R5; KTD1, KTD2, KTD3.

**Dependencies:** U1.

**Files:** `src/components/scene/bake/bakeLightmap.js` (nuovo), `src/components/scene/bake/bakeScene.js` (nuovo: scena del bake dalla stanza e dai mobili), un check per le parti pure (bordi, scala dell'atlas).

**Approach:**
1. Costruire la scena del bake: superfici della stanza e una copia della geometria per ogni istanza di mobile (U4), cielo con il sole come disco (`SkyTexture`), LED come pannelli emissivi (la RectAreaLight emette lungo -z). Il sole diretto escluso (KTD2).
2. Cuocere a blocchi di texel per frame (come `PROBES_PER_FRAME` in LightProbes.jsx), con progresso e annulla.
3. Denoise OIDN, riempimento dei bordi e cuciture (KTD3).
4. Un bake alla volta: un nuovo avvio annulla il precedente (come `bake()` in aoBaker.js).

**Patterns to follow:** `example/lightmap.js` del ramo della PR (scena del bake, `LightmapCamera`, denoise, bordi), aoBaker.js (un bake alla volta, annullo), LightProbes.jsx (lavoro a blocchi per frame).

**Test scenarios:**
- Chart adiacenti: nessun bordo nero lungo gli spigoli dopo il riempimento.
- Annulla a metà: la promessa risolve `null`, nessuna texture aggiornata.
- Due avvii di fila: il primo si ferma, vale solo il secondo.

**Verification:** su una scena vera la lightmap mostrata come texture di debug ha luce plausibile su tutte le superfici.

### U4. Srotolamento UV di stanza e mobili

**Goal:** ogni mesh visibile della stanza e dei mobili ha un `uv2` unico nell'atlas comune, con chiavi stabili per salvarlo e ritrovarlo.

**Requirements:** R3, R4; KTD3, KTD4.

**Dependencies:** U1.

**Files:** `src/components/scene/bake/bakeUv.js` (nuovo), un check per la parte pura (chiavi stabili, abbinamento delle `uv2` salvate alle mesh), le parti di `example/src/libs/` della PR che servono (`UVUnwrapper`, con la sua licenza MIT).

**Approach:**
1. Raccogliere le mesh: superfici della stanza (Room.jsx) e mesh dei mobili (SingleObject), con chiave stabile `superficie` o `idOggetto/indiceMesh`.
2. Per i mobili una copia della geometria per istanza (le geometrie dei GLB sono condivise tra istanze uguali).
3. Srotolare con xatlas, con `useInputUVs` come nell'esempio, e scrivere `uv2`.
4. Applicare `uv2` salvate (dal file, KTD4) senza srotolare.

**Test scenarios:**
- Due istanze dello stesso mobile → due zone diverse dell'atlas.
- Chiavi stabili: stesso stato → stesse chiavi; un oggetto aggiunto non cambia le chiavi degli altri.
- `uv2` salvate con una mesh mancante → bake considerato non valido, nessun errore.
- InstancedMesh (se presenti nei mobili): gestite o escluse in modo esplicito.

**Verification:** dopo lo srotolamento la vista "Atlas" dell'esempio non mostra sovrapposizioni.

### U5. Applicazione nel Tour (stato "pronto")

**Goal:** con un bake valido, la stanza e i mobili usano la luce precalcolata e il realtime pesante si spegne.

**Requirements:** R2, R9; KTD2, KTD7.

**Dependencies:** U3, U4, U2.

**Files:** `src/store/slices/settingSlice.js` (`RENDERING_VALUES`, `renderSetting`), `src/store/slices/workspaceSlice.js` (stato del bake: `bakeStatus`, `bakeProgress`), `src/components/scene/level/room/SurfaceMesh.jsx` (variante con lightmap del bake su `uv2`), i materiali dei mobili (SingleObject), `src/components/scene/level/room/Room.jsx`, `src/components/light/Light.jsx` (ambiente e fill come in "pronto").

**Approach:**
1. Una texture unica di sessione per la lightmap, ricaricata a ogni bake (come `roomAoTexture` in roomAo.js), `channel = 2`.
2. In "pronto": geometrie con `uv2` (U4), `lightMap` su stanza e mobili, `aoMap` della stanza spenta, ambiente solo per i riflessi (come `SpecularEnvironmentNode` dell'esempio), SSGI e denoise spenti (KTD7).
3. Negli altri stati: impostazioni dell'utente, come in Designer (R2).
4. Il controllo della firma gira quando cambia lo store, con un ritardo come `BAKE_DELAY` (LightProbes.jsx).

**Test scenarios:**
- Covers AE4. Rendering acceso senza bake: le impostazioni effettive sono quelle salvate dall'utente.
- Covers AE1. Bake pronto, poi un mobile spostato: stato "scaduto", ritorno al realtime.
- Uscita dal Tour: materiali della stanza come prima, nessuna variante in più compilata in Designer.
- In VR (WebGL): nessuna differenza rispetto a oggi (R9).

**Verification:** misura degli fps sul Mac: "pronto" ≥ preset di default; nessun errore in console nel passaggio avanti e indietro.

### U6. Interfaccia del tasto Rendering

**Goal:** dal tasto si vede lo stato e si avvia, segue o annulla il calcolo.

**Requirements:** R2, R5, R8.

**Dependencies:** U5.

**Files:** `src/components/ui/workspace-switch/WorkspaceSwitch.jsx` e il suo CSS.

**Approach:** accanto al tasto Rendering una piccola etichetta di stato. Il tasto "Calcola" / "Ricalcola" si mostra solo dove si può calcolare (R8): oggi coincide con le condizioni del tasto (desktop + WebGPU). Durante il calcolo: percentuale e "Annulla". Colori e misure dai token (`src/tokens.css`).

**Test scenarios:**
- Covers AE3. Annulla a metà: l'etichetta torna "senza bake" / "scaduto".
- Il tema warm e il tema scuro mostrano l'etichetta leggibile.

**Verification:** nel browser integrato (`npm run dev:http`) i quattro stati si vedono e si raggiungono.

### U7. Salvataggio e condivisione del bake

**Goal:** il bake finito va su R2 e nella stanza; un altro dispositivo con la stessa firma lo scarica.

**Requirements:** R6, R7; KTD6.

**Dependencies:** U5.

**Files:** `server/src/bakes.js` (nuovo, sul modello di `server/src/underlays.js`), `server/src/index.js` (route e `usedKeys` per la pulizia), `src/components/scene/bake/bakeApi.js` (nuovo: upload / download, gzip con `CompressionStream`), il documento della stanza (`src/sync/`) per `{ signature, url, date }` per livello, `server/api.check.mjs` (nuovi casi).

**Approach:**
1. Formato del file: piccolo header (versione, dimensioni dell'atlas, elenco delle chiavi) + `uv2` per chiave (KTD4) + lightmap, gzip.
2. Upload a fine bake; poi scrittura del riferimento nel documento Yjs (un solo campo per livello, l'ultimo vince).
3. All'ingresso in Rendering: firma uguale → download e stato "pronto".
4. Limite di dimensione come underlays (da calibrare: una lightmap 2048² RGBA half compressa).

**Patterns to follow:** server/src/underlays.js (file immutabili, `isOwner`, pulizia), src/plan/underlayFile.js (client).

**Test scenarios:**
- Covers AE2. Due browser sulla stessa stanza: il secondo mostra il bake del primo senza calcolare.
- Upload fallito (server spento): il bake resta valido in locale, avviso, nessun riferimento rotto nel documento.
- API: file troppo grande → 400; tipo errato → 400; GET di una chiave inesistente → 404.

**Verification:** `node server/api.check.mjs` passa con wrangler dev; AE2 riprodotto con due finestre.

### U8. Documentazione e taratura

**Goal:** il funzionamento e i valori tarati sono scritti dove li si cerca.

**Requirements:** tutti.

**Dependencies:** U1–U7.

**Files:** `docs/modalita-tour-undo.md` (voce "RENDERING DEL TOUR" aggiornata), `docs/sole-luce-pannelli.md` (bake del Tour accanto all'SSGI), `docs/stanze-condivise.md` (riferimento al bake nel documento), `AGENTS.md` (riga nella tabella dei doc solo se nasce un doc nuovo).

**Approach:** scrivere stati, firma, formato del file, valori di qualità (campioni, rimbalzi, risoluzione) e tempi misurati.

**Test expectation:** none -- solo documentazione.

**Verification:** Flavio ritrova in docs/ come si ricalcola un bake e cosa lo invalida.

## Verification Contract

- `npm run check` passa (compreso il nuovo `bakeSignature.check.mjs`).
- `npm run lint`: nessun errore nuovo nelle righe toccate (ci sono errori preesistenti nel repo).
- `node server/api.check.mjs` con `npm run sync:dev` e `ADMIN_TOKEN=test` per le route `/api/bakes`.
- Prova nel browser integrato con `npm run dev:http`: Tour → Rendering → Calcola → pronto; AE1–AE4; console senza errori; fps misurati prima e dopo.
- Prova in VR sul Quest che nulla è cambiato (R9), alla prima occasione di Flavio.

## Definition of Done

- R1–R9 veri sulla scena di prova di Flavio, AE1–AE4 riprodotti.
- Esito dello spike U1 scritto in questo piano (motore, valori, tempi).
- Documentazione aggiornata (U8).
- Nessun codice dello spike o tentativo scartato rimasto nel diff; nessuna dipendenza installata e non usata.

## Risks & Dependencies

| Rischio | Mitigazione |
|---|---|
| Il path tracer WebGPU di three-gpu-pathtracer è dichiarato "non ancora stabile" e il bake è in una PR in bozza | Versione fissata a un commit; fallback CPU di KTD1; lo spike U1 decide prima di scrivere codice vero |
| three-mesh-bvh 0.8 → 0.10 rompe bake AO / LED o il drag | Verificato in U1 con `npm run check` e prova del drag; se serve, il path tracer con la sua copia fissata |
| Bake lungo: il device WebGPU del Mac si perde o la pagina scatta | Lavoro a blocchi per frame, annulla, nessun salvataggio parziale |
| File del bake grandi (lightmap 2048² half) | gzip, risoluzione da `LED_MAX_SIZE`, limite di dimensione sulla route |
| Vetro e materiali trasparenti sbagliati nel bake | Caso di test in U1; vetro trattato come trasparente nella scena del bake |

## Appendix

### Esito dello spike U1 (14/12/2026)

**Go.** Il ramo `webgpu/aomap` di three-gpu-pathtracer (commit `22349d7`) cuoce la scena vera di prova (stanza condivisa di Flavio: tutta la casa, 19,5 × 11 m, 54 mesh, ~64 mila triangoli, 1 vetro, sole, 8 strisce LED) nel browser integrato, sul Mac di Flavio, in WebGPU.

| Impostazioni | Tempo totale | Note |
|---|---|---|
| Cucina dell'esempio, 1024², 15 rimbalzi, 100 campioni | ~10 s | riferimento |
| Casa intera, 1024², 5 rimbalzi, 64 campioni | 24 s (srotolamento UV 3 s) | pulita, ma interni scuri: la luce arriva soprattutto di rimbalzo |
| Casa intera, 2048², 15 rimbalzi, 100 campioni | ~3-4 min in primo piano (6 min misurati con la scheda in secondo piano) | più dettaglio; leggere macchie del denoise su un muro |

- Denoise OIDN nel browser (WebGPU): il risultato non ha grana.
- Lo srotolamento UV di tutta la scena, mobili compresi, con xatlas nel browser: ~3 s. Quindi le lightmap anche sui mobili sono possibili senza preparare i GLB.
- I LED vanno resi come pannelli emissivi (la RectAreaLight emette lungo -z); il sole come disco nel cielo (`SkyTexture`); l'intensità del cielo e dei LED è da tarare.
- Default proposto: 1024², 8-10 rimbalzi, 64-100 campioni (stima 30-60 s). 2048² come opzione "alta".
- Scena esportata con `GLTFExporter` da `window.__scene` (aggancio a `Renderer.render`); il codice della prova è rimasto nello scratchpad, fuori dal repo.

Lo spike ha portato alla scelta "lightmap su tutto" (Key Decisions, KTD3, KTD4, U4), decisa da Flavio il 14/12.

## Sources & Research

- Codice: `src/components/scene/level/room/aoAtlas.js` (atlas `uv1`, chart), `bakeAo.js` (BVH, Hammersley, bordi), `aoBaker.js` (worker, un bake per tipo), `roomAo.js` (texture unica di sessione), `SurfaceMesh.jsx` (varianti `aoMap` / `lightMap`), `src/components/light/LightProbes.jsx` (bake progressivo a blocchi), `server/src/underlays.js` (file su R2).
- Piano collegato: `docs/plans/2026-10-29-feat-baked-room-ao-plan.md`.
- three-gpu-pathtracer, PR #937 "WebGPU: Add AO map and lightmap baking" (bozza, milestone v0.0.32): https://github.com/gkjohnson/three-gpu-pathtracer/pull/937
- three-gpu-pathtracer README (WebGPU non ancora stabile, fissare three-mesh-bvh, MIT): https://github.com/gkjohnson/three-gpu-pathtracer
- three-gpu-baker (TSL, r186, scartato per maturità): https://github.com/Hoodgail/three-gpu-baker
- Afterlight (riferimento di resa): registro `/light/charts.json`, 768 campioni, 5 rimbalzi, lightmap + volume di irradianza + contatto, firma della geometria. Vedi memoria `visual-references`.
