# TestRimth architecture

This document describes the dashboard in `web/testrimth/`: its server, sandbox engine, NEAT controller, GPU worker and verification gate. For the Python engine in `src/`, see [`architecture.md`](architecture.md).

## 1. Components

```
                 +----------------------------- Browser (public/index.html) -----------------------------+
                 | Leaflet map (Esri imagery), zone tools, chat, report, receipt viewer, EN/AR           |
                 +----------------------------------------^---------------------------------------------+
                                                          | HTTPS (reverse proxy -> 127.0.0.1:8399)
+---------------------------------------- server.js (main thread) ---------------------------------------+
| router: question vs spatial execution, place / road / locality resolution (places.js, osm.js)        |
| job queue (one job at a time), live forecast (Open-Meteo, 30 min cache), GPU dispatch + validation   |
| verification gate, report builder, language-model narrator (numbers checked), display translation |
+----------------------------^-------------------------------------------------^-------------------------+
                             | worker_threads message                          | long-poll HTTP
+---------------- evaluator.js (sandbox worker) ----------------+     +-------- GPU worker (worker.py) --------+
| zone points, configs, stages 3-5 with the full Liwa engine   |     | PyTorch, float16, RAM only           |
| helper thread for parallel runs on the second core           |     | stage 1: configs x 256 x 2 years     |
| seedling layout, receipts with checksum                      |     | stage 2: top 16 x 1000 x 5 years     |
+---------------------------^----------------------------------+     | returns rankings only                 |
                            | require                                 +---------------------------------------+
+---------------- snap/ (read-only snapshot) -------------------+
| liwa/env.js engine, species, plants, plugins, strategies     |
| src/neat.js, nn.js, physics.js; data/brain.json (gen 8093)   |
+--------------------------------------------------------------+
```

## 2. Request routing

1. **Pure informational questions** (what, why, how, how many, or a question mark) get a grounded text answer. No simulation runs.
2. **Locality road queries** ("roads of Mzaira'a"):
   - `places.localityOf` detects the locality name.
   - `places.townOf` builds the boundary: the OSM admin relation from `data/localities.json`, intersected with the settlement cluster. The cluster is buildings plus residential land use, rasterised at 100 m, closed by 300 m, with holes filled, keeping the component around the town core. The outer edge is traced into a ring.
   - `places.localityNetwork` runs the road-network builder with strict clipping: each road is densified every 20 m and split into runs inside the boundary.
   - Names of localities outside the simulated sector return a refusal.
3. **Sector or named-road networks** ("Liwa roads", a named road) use `places.roadNetwork`.
4. **Explicit beautification or protection** of a single named road uses a single corridor (`aesTarget` / `roadside`).
5. **Drawn zones** run as polygons, grids or circles.

### Road-network classification

- Each 400 m segment (20 samples at 20 m) is scored on four quantities:
  - clear fraction: plantable shoulder samples outside buffers and canopy;
  - mean upwind Fryberger drift index;
  - dune share on the flanks;
  - shoulder salinity.
- Segments fall into three classes:
  - **blocked:** clear fraction below 0.35;
  - **exposed:** upwind drift at least 0.7 x the engine stabilisation threshold, or dune share at least 25%;
  - **sheltered:** everything else.
- Two exposed and two sheltered segments are picked, on different roads and at least 700 m apart. They become parts P1..P4:
  - **Protection parts:** a band 120 m upwind and 20 m downwind of the road.
  - **Beautification parts:** a band on both sides with a flowering front tier and shade trees behind.

## 3. Job stages

| Stage | Where | Work |
|---|---|---|
| Prep | server | Zone points, existing-canopy and infrastructure buffers, configuration list, calibration probes (one 2-year engine run per species mix and layout; one per mix for multi-corridor jobs). Results are memoised. |
| 1 | GPU | All configurations x 256 historical + 64 forecast-analogue scenarios, 2 years |
| 2 | GPU | Top 16 (best per species mix first) x 1000 full 5-year scenarios, ranking only |
| 3 | server | Top 3 x 128 stratified scenarios with the full engine (CPU fallback only; skipped whenever GPU stage 2 is present) |
| 4 | server | Ground preparation: the winner x 4 options; then completion of the winner's verification set |
| 5 | server | Winner on the live forecast track plus historical analogue years; irrigation schedule and planting windows |

**Multi-corridor fast mode** (`verification.mode = multi_corridor_fast`): the GPU stage-2 ranking covers all corridors in one batch.
- **Finalist screen:** the server checks the top 4 distinct finalists on 4 scenarios with the full engine (`finalist_screen` in the receipt). It applies a survival gate, then picks the highest 0.5 x survival + 0.5 x cumulative road protection when a road is threatened, otherwise the highest engine performance.
- **Reason:** GPU ranking alone sometimes selected mixes that verify at about 50% survival.
- **Winner verification:** the chosen winner is then verified on 16 stratified scenarios. The prep comparison uses 4 scenarios per option, and the forecast uses 8 tracks.

**Single-zone fast mode** (`verification.mode = single_zone_fast`): applies to every drawn zone (free polygon, circle, square grid, hex grid) and single corridors whenever GPU stage 2 is present.
- **Winner only:** the GPU stage-2 winner (already screened on 1000 scenarios) is the only candidate verified on the server. There is no top-3 finalist loop.
- **Budget:** 24 stratified scenarios, of which 6 per option feed the ground-preparation comparison, plus 8 forecast tracks (`TR_ZONE_VERIFY`, `TR_ZONE_PREP`, `TR_ZONE_FORECAST`).
- **Effect:** server verification takes about 1 to 4 s instead of 25 to 35 s, so the event loop keeps answering worker and job polls. Measured end-to-end time is about 10 to 12 s on the RTX 5060.
- **Receipt:** the `single_zone` block records the budgets.

**Fresh-receipt isolation:**
- Each zone submission is a new job with its own receipt, and the browser drops the previous plan and its receipt id before the run starts.
- The verification gate first checks that the response cites its own job's receipt (the first 16 characters of the checksum).
- When the gate rejects a response, the server logs the job, receipt, checksum and the exact field that differs, with both values.

**Verification gate and report fallback:**
- **Irrigation consistency:** litres per seedling are stored with precision matched to their size (3 decimals below 1 L, 2 below 10 L, 1 above). Daily m3 is always computed from the unrounded value. Before this, a row of about 100,000 seedlings at 0.164 L was rounded to 0.2 L, inflating its daily volume by 22%, and the gate correctly rejected the report.
- **Narration allowlist:** every number stored in the receipt is allowed, together with its 0, 1, 2 and 3-decimal roundings. This covers rows, irrigation peak, average, profile and cadence, windbreak and fence lengths, road protection, ground preparation and totals. Bulky geometry arrays are skipped. Rejected numbers are logged with the receipt id and the pass number.
- **Temperature:** narration and answers use temperature 0. Session titles use 0.3 to stay distinct.
- **Deterministic fallback:** if the gate rejects a narrated report, the report is rebuilt from the receipt alone (deterministic narration) and checked again. Only a receipt that is itself inconsistent can still fail.

**Stratified scenarios** cover:
- every historical climate window equally, including extreme years;
- soil multipliers drawn by Latin square;
- forced crises in 15% of scenarios, rotating through crisis types.

## 4. Liwa engine summary

- **Grid:** 160 x 160 cells of 100 m. Each cell holds terrain class, elevation, drift potential, groundwater depth and salinity, infiltration and field capacity.
- **Daily step per plant batch:**
  1. water balance in two soil layers plus a deep moisture store;
  2. salinity, including capillary rise in sabkha and leaching;
  3. heat with surface reflection;
  4. burial and erosion from the Fryberger drift index;
  5. growth, health and mortality by cause.
- **Neural manager (NEAT champion):** decides planting, species fit, surface and deep irrigation, leaching, and fences.
- **Species policies:** stomata, allocation, stress signal.
- **Reward:** dune stabilisation first, then shade unlocked on stabilised dunes, with efficiency and diversity constraints. Activity gates prevent high scores from low spending alone.

## 4a. Irrigation regime (sandbox)

`snap/liwa/env.js` applies a declared field regime on top of the champion's weekly care decision. It does not apply to palms or ornamentals:

| Phase | Rule |
|---|---|
| Days 0-150 | Drip floor: trees 1.2 L (1.5 L May-September), shrubs and grasses 0.8 L (1.1 L in summer), per seedling per day |
| Days 150-180 | Floor ramps linearly to zero |
| Days 180-730 | Network decision only |
| Days 730-1825 | Network dose x taper, falling linearly to `1 - 0.65 x deepRoot` (Ghaf 0.35, Samr 0.45, Arta 0.55, Rimth 0.61) |

- **Switch:** set `TR_EST_REGIME=0` to turn the regime off.
- **Leaching:** pulses are not changed.
- **Evaluator outputs:** the evaluator tracks drip per plot per year in the verified runs. Each irrigation row in the receipt carries:
  - `peak`: the highest 14-day block on the two-year forecast track, with `age_year` and `cadence`;
  - `annual_avg`: the 5-year verified mean;
  - `profile`: years 1-5, each with a cadence;
  - `peak_exceeds_avg`.

  `operations.irrigation_regime` declares the parameters.
- **Measured effect:** on the Mzaira'a road network, survival was 78.1% with the regime and 77.9% without it, and mean demand was 8.44 m3/day vs 8.55. Arta rows show an establishment peak of 1.1 L/seedling/day against a 5-year mean of 0.1. Ghaf rows taper to 1.5-2.5 L by year 5.

## 4b. Road protection and windbreaks (sandbox)

- **Windbreak plots (`st.wbk`):** windward-row plots (`role = windbreak`) in protection corridors. In drawn zones they are high-flux windward plots within 600 m of a road.
  - They are always fenced at planting, and the fence is renewed below 0.5 strength until day 730 (`WBK_DAYS`).
  - They are planted with the winning mix's pioneers, Arta first.
  - Fence stability contributes 0.6 to `stabOf`.
- **`roadDrift`:** evaluates the engine shelter kernel on yearly stability snapshots (`_stY`), giving `reduction_pct` (cumulative, `basis = cumulative_5y`). It also reports `year5_reduction_pct` and `shelter_cap_pct`.
- **Ground preparation:** `road_weighted` selection, checked by the gate. `ground_prep.windbreak` records plots, fence length and Arta seedlings. `label_ar` is shown in the summary card.

## 5. NEAT

- **Genome:** node and connection genes with historical innovation numbers. Networks start with no hidden cells.
- **Mutations:**
  - add connection;
  - split connection (new hidden cell);
  - perturb weights;
  - prune idle structure.
- **Speciation:** a compatibility threshold adapts to a target number of families. Stagnant families are recycled. Young hidden cells get grace periods. A small inter-family mating rate is allowed.
- **Injection:** new senses and decisions can be added to every brain without erasing learned weights.
- **Champion:** generation 8093 of `liwa_desert_v1`, stored in `snap/liwa/data/brain.json`. Its SHA-256 hash is recorded in every receipt.

## 6. GPU worker protocol

1. **Launch.** The PC pipes `worker.py` from the server into `python -B -` with `CUDA_CACHE_DISABLE=1` and `PYTHONDONTWRITEBYTECODE=1`. No file is written on the PC.
2. **Long poll.** The worker long-polls for a task, sending its token and an `X-Worker` version header. Outdated workers are refused (HTTP 426).
3. **Task payload:**
   - site arrays (groundwater depth and salinity, field capacity, percolation, salinity, drift);
   - species parameter arrays;
   - configurations (species set, density, cost, fence, calibration weight);
   - scenario descriptors and the weather base;
   - optional forecast;
   - the stage-2 scenario set.
4. **Server validation.** The server checks array shapes, finite values, index ranges, and that the stage-2 set follows the stage-1 selection rule. Invalid stage-2 results are recomputed on the CPU.

## 7. Verification gate

`server.js` re-checks every receipt before display:

- checksum;
- markers against placements;
- metric ranges;
- rows and irrigation;
- the canopy rule (at most 2% within 40 m);
- ground-preparation quantities;
- road-protection consistency;
- layout:
  - pitch equals the engine spacing within 5 cm;
  - every seedling lies within 48.5 m of its plot centre;
  - every seedling is inside the Liwa bounds and the drawn or locality boundary;
  - every seedling is outside building, road and sightline buffers.

## 8. Privacy and secrets

| Secret | Where it lives | Committed |
|---|---|---|
| GPU worker token | `data/gpu_token`, generated on first start | No |
| Language-model key | `GROQ_API_KEY` environment variable | No |

- The GPU token is never sent to the browser.
- Receipts and approvals stay in `data/` and are not committed.

## 9. Snapshot integrity

- **Genome hash:** the champion genome in `snap/liwa/data/brain.json` (generation 8093) is identical to the deployed one. Its hash, `genome_sha256`, matches the receipts.
- **Snapshot hash:** `snapshot_sha256` covers the full engine files. It differs from deployed receipts for two reasons:
  - code comments in this repository were translated to English;
  - event-log labels were cleaned of pictographic characters.

  The numerical behaviour is unchanged.
