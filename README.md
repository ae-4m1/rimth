# rimth

**Physics-governed desert afforestation digital twin for Liwa, UAE, with a NEAT neuroevolution controller, a GPU screening worker, and a map-based planning dashboard (TestRimth).**

> **Status: research prototype.** Scope is restricted to the Liwa / Mzaira'a sector (a 16 x 16 km grid at 100 m resolution).
> All parameter values are model calibrations and literature estimates, not field measurements. Results are exploratory.
>
> Last updated: 2026-12-19 (Tatweer Hackathon Edition 2 submission).

**Live demo:** https://kfntest.com/testrimth · **Demo video:** [Watch the Rimth Live Walkthrough](https://drive.google.com/file/d/1mZA8tip7BA_dJYVjZ2i9oWu7uKlbF-kf/view?usp=sharing)

---

## Contents

1. [Overview](#overview)
   - [Try it live (for judges)](#try-it-live-for-judges)
   - [Changes since Milestone 3](#changes-since-milestone-3)
   - [Evidence from real users](#evidence-from-real-users)
2. [What is in this repository](#what-is-in-this-repository)
3. [TestRimth: the primary dashboard](#testrimth-the-primary-dashboard)
4. [Liwa physics engine](#liwa-physics-engine)
5. [NEAT neuroevolution and the generation 8093 champion](#neat-neuroevolution-and-the-generation-8093-champion)
6. [GPU worker architecture](#gpu-worker-architecture)
7. [Verification gate and simulation receipts](#verification-gate-and-simulation-receipts)
8. [Data sources and the DEM GeoTIFF](#data-sources-and-the-dem-geotiff)
9. [Getting started](#getting-started)
10. [Configuration](#configuration)
11. [Python engine (src/)](#python-engine-src)
12. [Repository layout](#repository-layout)
13. [Roadmap](#roadmap)
14. [Assumptions and limitations](#assumptions-and-limitations)

## Overview

Liwa, on the northern edge of the Rub' al Khali, sits among some of the tallest mobile dunes on Earth. Planting there fails for three recurring reasons:

- **Sand:** seedlings are buried or sand-blasted where dunes are still mobile.
- **Salt:** brackish groundwater builds salt in the root zone without leaching.
- **Water:** fixed irrigation calendars waste water in cool months and run short in heat waves.

rimth tests every planting decision in a simulation before anything is recommended. A neural network chooses species, density, timing and irrigation for each site inside a physics engine. Thousands of climate, soil and crisis scenarios then stress-test the result. Every number shown to a user comes from a stored simulation receipt; the language model only narrates.

### The problem

Desertification and sand encroachment are a daily cost in Al Dhafra. In Liwa and the Mzaira'a sector, wind-blown sand buries roads and farm edges, and it has to be cleared again and again. Green belts and palm-frond windbreaks can stop it, but only when the right native species are planted in the right place, at the right spacing, with enough water to survive the first summers. Today those choices are mostly made by experience, and failed plantings cost water, seedlings and years.

### The solution: Rimth

Rimth turns a drawn area, a named road or a locality into a tested planting plan. For each site it chooses native species (such as Ghaf, Samr, Arta, Rimth and Ghada), windbreaks, spacing and an irrigation schedule. It checks them over five years of simulated climate in a physics engine run by a trained neural controller (the generation 8093 champion). It then returns a plan with exact seedling positions, a dated irrigation and weather schedule, a survival estimate, a road-protection estimate and an Excel execution plan. A 3D virtual walk shows the plan growing over five years and how the belts shelter the road from the wind.

### Who benefits

- **Municipalities and road authorities:** where to plant to keep sand off roads, with a plan file they can hand to contractors.
- **Environment and afforestation agencies:** native species mixes, survival estimates and water budgets checked before planting.
- **Farm and land owners:** shelter belts for farms on the edge of mobile dunes.
- **Researchers and students:** an open, inspectable simulation of sand, salt and water trade-offs.

### Try it live (for judges)

Live dashboard: **https://kfntest.com/testrimth**

Demo video: [Watch the Rimth Live Walkthrough](https://drive.google.com/file/d/1mZA8tip7BA_dJYVjZ2i9oWu7uKlbF-kf/view?usp=sharing)

1. Choose **EN** or **AR** with the language button (English is the default).
2. Draw a zone on the map, or ask for a road or a place in Liwa / Mzaira'a in the chat box.
3. Wait for the study: the progress card shows each stage. With the GPU worker online, existing-tree detection and screening run on an RTX 5060; when it is offline, the server CPU does the same work automatically.
4. Read the plan: species, seedling dots on the map, survival, road protection, water and cost, then download the Excel execution plan.
5. Press **Virtual walk** to fly over the plan in 3D, move the timeline from year 1 to year 5, and turn on **Wind shadow** to see the air stop at the belts.

### Changes since Milestone 3

- **GPU existing-tree detection (NVIDIA GeForce RTX 5060, PyTorch, CUDA Graph).** The worker (`tr-gpu-4`) now detects existing trees from satellite tiles, a port of the server's detector. Every step runs on whole batches of blocks, crowns come back in one transfer per batch, and the distance transform is replayed as a CUDA Graph. On a 92-block area, detection on the GPU fell from **5.3 s to 0.67 s**, and the study's whole tree-detection step from **7.8 s to 2.06 s**. Both runs found **6,137 trees**. The output is identical to the previous GPU version and, on identical pixels, to the server's JavaScript detector; against the server path the count differs by 0.6% (6,176), only because the JPEG decoders differ. The worker falls back to the server CPU when it is offline or fails.
- **Wind shadow as a one-way wind tunnel (`tunnel1`).** Air streaks in the 3D walk now start only on the upwind edge of the zone and run in the prevailing wind direction. At a windbreak, shrub or tree they brake almost to a stop and fade, and new streaks start again only on the upwind edge. Calm, empty channels stay behind the belts: about 1% of visible streaks are inside sheltered areas, and those are fading. One mesh and one draw call; about 0.6 ms per frame update in testing.
- **Cleaner 3D walk.** The crowded side information panel was removed, so the view is clear and the Back to map button is never covered.
- **One language across the 3D walk (`lang2`).** The walk follows the language chosen on the dashboard: English left-to-right or Arabic right-to-left, from the loading screen and its status line to the bottom bar, tooltips, legend and help card, with no mixed strings.

The NEAT controller (generation 8093), the engine physics and the Stage 1 and Stage 2 screening are unchanged.

### Evidence from real users

Feedback from people who tried Rimth. Testers are anonymous: no names or personal data are recorded here, as the competition rules require.

- **Municipality employee (Khorfakkan Municipality)**
  - *Observed:* explained the exact workflow and file format municipalities use to receive afforestation zone files.
  - *What we changed:* this shaped how Rimth structures its exported plans and its Excel and report outputs for real government handoff.
- **Peer tester (student)**
  - *Observed:* entering the 3D virtual walk from the English site still showed Arabic text in the loading screen and the bottom controls.
  - *What we changed:* unified language handling in `walk/` (`lang2`). The walk now matches the entry language fully, English left-to-right or Arabic right-to-left, with zero mixed strings.
- **Local tester (family member)**
  - *Observed:* recommended expanding the native tree species database to cover even more desert flora.
  - *Plan:* recorded as a priority expansion of the species catalogue, alongside the current balance of native UAE species (Rimth, Arta, Ghaf, Samr, Ghada). See the [Roadmap](#roadmap).

## What is in this repository

| Path | Component | Language |
|---|---|---|
| `web/testrimth/` | **TestRimth**, the primary planning dashboard (served at `kfntest.com/testrimth`): HTTP server, job pipeline, map UI, place resolver, verification gate | Node.js 18, no npm dependencies |
| `web/testrimth/snap/` | Sandbox snapshot of the Liwa physics engine, the NEAT implementation and the trained champion (generation 8093) | Node.js |
| `web/testrimth/public/gpu/worker.py` | Standalone GPU worker (RTX-class CUDA GPU, runs entirely in RAM): Stage 1 and Stage 2 screening and existing-tree detection | Python 3 + PyTorch |
| `web/testrimth/public/walk/` | 3D virtual walk (three.js): the plan over five years, drone view and wind shadow, English or Arabic | JavaScript |
| `web/rimth/` | Public landing page (served at `kfntest.com/rimth`) | Static HTML/JS |
| `src/` | Python biophysical and planning engine (Parts 1 and 2: soil water, salinity, sand transport, hydraulics, network topology, phasing) | Python 3 |
| `docs/` | Architecture documentation | Markdown |

## TestRimth: the primary dashboard

TestRimth is a chat-plus-map planner. A user either draws a zone on the satellite map (circle, square grid, hex grid, free polygon) or types a request. Requests can name a place:

- a named road, for example "Sheikha Salama Road";
- the whole sector's road network ("Liwa roads");
- a locality's roads ("Mzaira'a roads").

The system then frames the zone, runs the pipeline and returns a verified plan.

### Request routing

- **Conversational mode.** Chat is natural by default; the engine runs only for a drawn zone or a planting request for a named place.
  - **Small talk** (greetings, "how are you", thanks, goodbye, in English or Arabic) is answered at once from short templates in the user's language. No model call, no simulation, no receipt card, no source note.
  - **Questions** about the platform, the native species (Ghaf, Samr, Arta, Rimth, Thumam, Sidr, date palm) or greening science get a short, friendly answer in the user's language. The model receives a fact sheet built from the engine's species table and the pipeline description, plus the last 8 messages.
  - **Follow-ups on the active plan** ("why Arta here?", "how much does the plan cost?") also receive a summary of the plan's receipt: species and seedling counts, survival, water, cost, fences, road exposure and target status, dune crest coverage and the main causes of loss.
  - **Number check:** every number in a reply must appear in the facts or the receipt, and the reply must be in the user's language; otherwise it is retried once and then replaced by the deterministic engine answer.
  - **Plain chat replies** show typing dots instead of the simulation progress card, do not light the four pipeline stages, and never carry a receipt card, the approval row or the Excel button. Those belong to spatial plans only.
  - **Model fallback:** when the primary model hits its daily quota, the call moves to the next model in `TR_MODEL_FALLBACK` (default `openai/gpt-oss-20b`). The limited model rests until the time the API reports.
- **Spatial execution by default.** Mentioning a road, street or zone frames it and runs the full simulation without asking for confirmation. Purely informational questions (what, why, how, how many) get a text answer instead.
- **Locality boundaries.** "Roads of Mzaira'a" resolves to a locality polygon, clips the roads to it, then classifies and studies them:
  - **Polygon:** the OpenStreetMap administrative boundary (relation 13251501) intersected with the settlement cluster. The cluster is buildings plus residential land use with a 300 m morphological closing, about 10.7 km2.
  - **Clipping:** only road segments inside the polygon are kept. Plots outside it are rejected, so corridors never spill into the surrounding desert or neighbouring localities.
  - **Outside names:** localities outside the simulated sector receive an explicit refusal instead of invented numbers.
- **Multi-corridor road networks.** Main roads are split into 400 m segments and each segment is classified from the engine's upwind Fryberger drift index and dune share:
  - **exposed** segments get an upwind dune-protection corridor;
  - **sheltered** segments get a roadside beautification corridor (flowering front tier, shade trees behind);
  - **blocked** segments (farms, buildings) are skipped.

  Representative segments (P1..P4) are studied together in one job, in a mixed mode. Placement respects farms, buildings, road clearance and 30 m junction sightlines.

### Road sand-drift protection

- **Road exposure detection:**
  - Road samples (every 25 m) are taken inside the zone and up to 400 m downwind of it, along the prevailing sand-transport direction.
  - A sample is *exposed* when both hold:
    - its baseline Fryberger drift index is at or above the active-sand threshold;
    - at least 50 m of the zone lies in its upwind corridor, within 400 m.
  - Only exposed road can be sheltered by the plan.
- **No roads in range:** when no road is exposed, no percentage is computed. The tile reads "No roads in range" in a neutral colour, the details and the Excel summary say so, and the plan is judged only on dune stabilisation and seedling survival.
- **Actionable road corridor:**
  - The headline reduction is measured only on exposed segments within 450 m downwind of a planted plot or fence (from the plot edge), the range at which the engine's shelter kernel still acts. Exposed road farther away does not dilute the figure.
  - It compares the sand reaching that covered road with and without the plan, cumulative over 5 years.
  - The covered and exposed lengths are reported together ("18.6 km protected out of 23.8 km exposed") in the details and in the Excel summary sheet. The all-exposed and all-roads values stay in the receipt for transparency.
  - A percentage is shown only when at least 250 m of exposed road lies within the plan's reach; a shorter sliver is not treated as a protected corridor.
  - Otherwise the tile reads "No road within plan reach" in a neutral colour, with the exposed length, any covered metres, and a prompt to extend the drawn zone toward the road on its upwind side. The Excel summary sheet says the same, and the plan is judged on dunes and survival.
- **Replicated dune belts shelter roads:**
  - In dune-belt zones the engine simulates one representative plot per stratum and replicates it to the other belts.
  - Each replicated belt now shelters the road with its representative's yearly stability. Earlier, only the simulated plots were counted, which understated road protection in large belt zones.
- **Length-aware target:**
  - The *potential* is the reduction this layout would give on the covered road if every plot were fully stabilised.
  - The target is half of that potential, so it scales with how much road the plan actually reaches. The engine's shelter ceiling (70%) caps both values.
  - The tile shows "Target met" or "Below target" against that target. The Excel summary sheet (English and Arabic) uses the same value and status.
- **Windbreak rows:** the windward outer row of every road-protection corridor gets a porous palm-frond or mesh sand fence at planting. The fence is renewed whenever it falls below half strength until day 730, then left to decay. A high-flux windward plot within 600 m of a road in a drawn zone gets the same treatment. The row is planted with the pioneers of the winning mix, Arta first when the mix includes it. The fence cost is charged in the engine. `TR_WINDBREAK=0` turns this off.
- **Cumulative metric:** road protection is cumulative over 5 years. Plot stability is sampled at the end of each simulated year, so early fences and slow canopy growth both count. The year-5 end state and the engine shelter ceiling (`SHELTER_MAX`, 70%) are reported alongside.
- **Road weighting:** when a threatened road exists, the ground-preparation choice and the multi-corridor finalist screen weight road protection explicitly:
  - Ground preparation: among options that meet the survival threshold, the highest cumulative road protection wins. Less intervention wins ties within 2 points.
  - Finalist screen: the top 4 GPU finalists are checked on the full engine. Among those meeting survival, the pick maximises 0.5 x survival + 0.5 x road protection.
- **Measured on the Mzaira'a road network:**
  - Survival stayed at 77.8% (78.1% before).
  - Road protection was 46.1% cumulative and 52.2% at year 5. With direct planting the windbreak rows add 4.5 points (36.5% to 41.0%).
  - A 240 m upwind belt raised protection to 51.9% / 58.7% but cut survival to about 60%, so the belt stays at 120 m (`TR_PROT_UP`).
  - The 65-85% range is not reached under the engine's physics. The shelter ceiling is 70%, and some threatened road lengths have no plantable plots upwind (buildings, farms, existing canopy).

### Job pipeline

```
request -> zone points (strict clipping, canopy and infrastructure buffers)
        -> Stage 1  GPU: all species configurations x short scenarios (2 years)
        -> Stage 2  GPU: top 16 x 1000 full scenarios (5 years), ranking only
        -> Stage 3  server: finalists x stratified scenarios with the full engine
        -> Stage 4  server: ground preparation comparison (direct, bio-binder spray, frond fence, hybrid)
        -> Stage 5  server: live 16-day forecast track + historical analogue years
        -> receipt -> verification gate -> instant report (built from the receipt)
        -> background: language-model wording (re-checked by the gate) + evolutionary simulation lab (advisory)
```

- **Multi-corridor fast mode.** For road networks with a GPU stage 2, the finalists are ranked on the GPU in one batch covering all corridors. The server screens the top 4 finalists on 4 scenarios with the full engine, then verifies the selected winner on 16 stratified scenarios.
- **Caching.** Deterministic results (zone points, calibration probes) are cached, and the most common locality is pre-warmed at startup.

### Seedling layout

Seedling positions inside each 50 x 50 m plot sit on an exact geodesic lattice:

- `d_lat = spacing_m / 111320`, `d_lon = spacing_m / (111320 cos(lat))`;
- along-row and cross-row spacing equal the reported spacing, and the spacing is never shrunk to fit more points;
- offsets are stored in centimetres;
- map dots use a zoom-adaptive true ground radius, with a minimum of 2.5 px.

### Irrigation schedule

The schedule gives a row-by-row plan:
- **Establishment peak:** the highest 14-day mean drip dose on the two-year live-forecast track, with its dates.
- **Five-year average:** the 5-year daily average from the verified runs.
- **Yearly profile:** a per-year profile for years 1 to 5.

Each value is given in L/seedling/day and m3/day. Each entry also carries field drip cadence metadata (declared field guidance; the engine only computes daily equivalents):

| Seedling age | Drip interval |
|---|---|
| Year 1 (establishment) | every 2 days for trees, every 2-3 days for shrubs |
| Year 2 | every 3-4 days |
| Year 3 | weekly |
| Years 4-5 | every 14 days, skipped after 10 mm of rain or more |
| Any year below 0.05 L/day | no regular irrigation (rain and deep moisture only) |

The verification gate checks that all irrigation volumes are consistent and that the `peak_exceeds_avg` flag is correct.

### Report

The report has three sections: recommendation, summary cards, and application method. Technical details sit behind an expandable panel.

- **Instant report.** As soon as the receipt passes verification, the answer is returned with a deterministic report written from the receipt alone, so the user does not wait for the language model (typically 2-5 s saved; end-to-end runs measure about 10-15 s).
- **Background wording.** The language model then writes its narration in the background. The same verification gate re-checks it, and if it passes, the client swaps the text into the same card without moving the scroll position (`GET /api/job/<id>/narration`). If the model is rate-limited or a number is rejected, the receipt-based report simply stays. Numbers never change between the two versions.

### Evolutionary simulation lab (advisory)

After the verified answer is delivered, an additive background layer (`advisor.js` plus the `lab` operation in `evaluator.js`) replays alternative planting techniques for the same zone. Nothing is shown in the chat, which keeps the verified answer short: the results are kept in the plan state and exported only in the "Simulation lab" sheet of the Excel execution plan. It is advisory only. It never edits the receipt, the verified plan, the map or any stored data.

- **Live environmental context.** For the zone's own centre coordinates, three open sources are fetched in parallel, each with a hard 4-second timeout and a memory plus on-disk cache:
  - Open-Meteo 16-day forecast, kept day by day: wind, gusts and direction, temperature, humidity, reference evapotranspiration, rain and rain probability;
  - NASA POWER monthly climatology for all 12 months: mean and highest temperature, humidity, wind speed and direction, rain;
  - ISRIC SoilGrids topsoil texture estimate.

  A failed source falls back to its cached copy or to the engine's local weather record. The export states the status of each source.
- **How live data reaches the champion.** The generation 8093 network is frozen, so no input neurons were added. The live forecast conditions the weather it already senses: the first 16 days come from the forecast and the rest of the five years from historical analogue years, with drift scaled by the wind-speed ratio. The SoilGrids estimate (250 m resolution) is used in the explanation only, not in the physics.
- **Ten techniques**, all on the verified plan's species mix so that differences come from the technique, each over 4 five-year scenarios with common random numbers:
  - standard layout (role rows, standard spacing, no windbreaks) and the current verified plan;
  - higher and lower density (spacing x0.8 and x1.3);
  - palm-frond fences on every plot, fences plus bio soil-stabiliser spray, and spray alone;
  - the alternative layout (rows or free);
  - pulse irrigation every 3 days and weekly, delivering the same water as the daily drip. Pulse irrigation is a lab-only option and is off on every verified run.
- **Fitness:** 40% sand stabilisation (mean of drift reduction and dune stabilisation), 40% five-year seedling survival and 20% water efficiency (living seedlings per m3). Each criterion is taken as a ratio to the standard layout, capped at 2, so no single unit dominates.
- **Lean plan selection:** after the winner is chosen, large zones get a plant spacing and fence decision per stabilisation belt. The plan uses the fewest seedlings, then the least water and cost, while keeping at least 95% of the dense plan's road protection and 90% of its dune stability. Every representative belt is simulated on its own, so the 25% species cap no longer hides belts from the result. Small zones test wider spacing under the same limits. The comparison is stored in the receipt as `lean_plan`.
- **Existing trees as points:** before planning, the server reads the satellite image of the study zone and marks each existing tree with its position and crown radius. Plots already protected from the wind or occupied by these trees are left out, so new seedlings go to the exposed gaps. The count is approximate: in a by-eye check of 120 random points in the Tal Mireb area, about 80 to 85% were trees, and crowns narrower than about 2.2 m are not counted. Results are cached per image block in `data/trees/`, which is not committed. Check the imagery provider's terms before using the detection outside research.
- **Phone layout:** the panel is a bottom sheet with three stops (map, metrics, full details), a side panel when the phone is held sideways, a folded map key, and touch targets of at least 44 px.
- **Output:**
  - the best 2-3 techniques, each with its effectiveness versus the standard layout, the change in each criterion, and whether it beats the verified plan;
  - the least suitable technique;
  - a summary of the live data for the zone.

  Differences under 1% are marked as marginal. Explanations are templates filled from the simulated numbers and the live data; no free text is generated.
- **Guardrails:**
  - the lab starts only after the answer is returned and always yields to user jobs between techniques;
  - at most one lab runs at a time, with a queue limit of 3;
  - each lab has a 25 s compute budget, after which partial results are marked, and an overall 90 s cap;
  - the client polls `GET /api/job/<id>/lab` in the background; Approve waits up to 15 s for a lab that is still running so the workbook includes it.

### Interface: Desert Liquid Glass

The dashboard is a full-screen live satellite map with warm amber glass surfaces floating over it (`backdrop-filter: blur(20px) saturate(140%)`, `rgba(48, 36, 20, 0.72)` panels with a `rgba(235, 200, 130, 0.22)` glass rim and soft shadows, so text stays readable over the Liwa imagery). Accents: desert gold `#E5C17B` for active buttons and headings, turquoise `#4FD1C5` for success states and the study-zone outline, coral `#E07A5F` for warnings and exposed rows. Text uses IBM Plex Sans Arabic; numbers and percentages are isolated left-to-right (`89.8%`, `10.2 m³/day`). The layout mirrors with the language: the panel sits on the right in Arabic and on the left in English. Only the front end changed; the API routes, the engine and the Excel export logic are untouched.

- **Top bar, three floating capsules:**
  - identity: the round gold Rimth logo (it also opens the tour) and the active sector pill ("Liwa · Mzaira'a");
  - live weather: today's maximum temperature, wind speed with a direction arrow, and gusts from the live forecast, plus a small GPU-worker status dot;
  - controls: "How it works?" (tour), the language switch (EN / AR) and the account menu (saved chats and theme).
- **Chat and result panel:** a floating glass card (24 px corners) with the study title and a `+` button for a new study, then a four-stage progress strip (Check, Simulate, Verify, Result) driven by the backend job stages. A result card shows:
  - the recommendation title with one summary line (seedlings, spacing, fence length, soil);
  - a 3x2 metric grid: 5-year survival with the worst-10% value, road protection with its target status, crest coverage with stabilising belts, cost in million AED over 5 years, water in m3/day with the peak month, and area in hectares with the zone shape;
  - segmented tabs for the details: Planting (species, counts, spacing and planting windows), Irrigation, Soil, and Receipt (the verified receipt badge and all technical details).
- **Action row inside the panel:** a large glossy gold **Approve plan** button, an **Excel** button (enabled after approval, for downloading again) and a coral **X**, with the text input ("Ask about the plan or request a change...") and the dictation microphone directly below.
- **Map overlays:** the drawing toolbar floats at the bottom centre of the map (Free polygon in active gold, Circle, Square, Hexagon); the map key card sits in the opposite bottom corner (species in the plan, existing tree cover, the dashed turquoise study zone, fences on exposed rows, protected roads, rejected points, and an "All species" toggle); zoom, full screen, fit and planted-sites buttons form a vertical capsule in the top corner. On the map the study zone is a dashed turquoise line, seedlings are species-coloured dots with a white rim, and a small glass label above each group shows its name, species, seedling count and spacing.
- **"How did the network decide?" panel:** the Gen 8093 badge (a small icon on mobile) opens a glass panel with a three-layer diagram filled with the current plan's own numbers (`public/neural/neural-panel.js`).
  - Inputs shown: wind speed, groundwater salinity, sand drift and maximum temperature. Decision side: species, seedlings, fence length and water use. Selecting an item lights its connections and explains its role.
  - Dashed items are design rules (for example the windbreak species and fence length) that are tested in runs the network drives, not direct network outputs. Road coverage is listed as a calculated result, not as a network input.
- **GPU stage text:** while the worker runs, the progress card states the real number of combinations screened (with the physics model calibrated by Gen 8093) and then the number of scenarios used to pick the best candidates.
- **Cancelling a study:** a Cancel button sits beside the running counter on desktop and mobile. It frees the interface at once and sends `POST /api/zone/cancel` with the study's `job_id`.
  - Queued studies are removed. A running study stops between two simulation runs, so no run is cut in half and later results are unaffected.
  - Reloading or leaving the page also stops its study. Nothing about a running study is kept as a lock in browser storage.
  - Every request has a deadline. Short network drops during a study are retried; after 25 seconds without contact the interface is freed. Failed and cancelled studies offer "Try again".
- **Lost GPU worker:** a worker that has taken a task must return it within 45 seconds (normal runs take about 8 seconds). Otherwise, or if the same worker asks for new work while still holding a task, the study ends with the status `gpu_expired` and the queue moves on. If the worker is already offline when a study starts, the server CPU does the screening instead. The server accepts worker versions `tr-gpu-3` and `tr-gpu-4`; only `tr-gpu-4` receives existing-tree detection tasks.
- **Mobile:** a compact top bar (menu, "Rimth · Liwa · Mzaira'a · 31°", gold logo), zoom buttons on one side and a round gold drawing button on the other that opens the zone tools. The panel becomes a draggable bottom sheet: collapsed, it shows the recommendation and the three key metrics (survival, road, cost) with "Swipe up for details"; expanded, it shows everything. A fixed bottom row holds the wide gold Approve button, a round download button and a round chat button.

### Guided tour

A "How it works?" button in the top control capsule (or the gold logo) opens an eight-step spotlight walkthrough (`public/tour/tour.js`) that explains both the interface and how the system works. The tour also opens by itself on every new visit (once per browser tab, so reloading or switching the language does not restart it). Clicking outside the tour card or pressing Esc closes it; the steps have no Skip button. The steps cover:
1. the Liwa - Mzaira'a digital twin map and its data (Copernicus 30 m DEM, Sentinel-2 vegetation mask, OpenStreetMap roads, 1,825-day simulation);
2. drawing a zone with the floating tools, or asking in the chat;
3. the live weather capsule and how the 16-day forecast drives the simulation, planting windows and irrigation timing;
4. the neural network at work: the four-stage strip, the frozen NEAT generation 8093 champion, RTX 5060 screening of species and layout combinations across scenarios, and the server re-run in the exact Liwa physics engine (Fryberger drift index), with server CPU fallback;
5. the result panel: recommendation, six metrics and detail tabs;
6. seedlings and layers on the map, with the map key;
7. the verification gate and SHA-256 receipt (the Receipt tab);
8. approving the plan and the six-sheet Excel workbook.

The tour text is written in English and Arabic and follows the language toggle. On the last step, the "Run the sample" button (in place of Finish) closes the tour, flies the map to a fixed dune-belt polygon and draws it with the normal dashed zone outline. It then runs the polygon as a free-polygon study in the active UI language. The polygon is the belt between Mahdar Wafd (west) and Merwan (north), southwest of Mzaira'a, bounded by the desert road loop. Its 22 vertices are copied from a successful free-polygon run on 2026-12-13 (receipt 5e770072c80a7772).

### Progress card

While a study runs, the chat shows one progress card that is updated in place:
- **Smooth bar:** a 100 ms ticker (plus `requestAnimationFrame`) eases the bar within the current stage's band, starting at 4% the instant the request is sent:
  - weather and spatial clipping: 4-25%;
  - RTX 5060 screening: 25-65%;
  - server verification: 65-88%;
  - receipt-verified report: 88-96%;
  - 100% on completion.
- **Never stalls or reverses:** backend stage events only move the bar forward, and a slow time-based creep keeps it moving on slower runs. A light shimmer runs on the fill.
- **Seconds counter:** below the bar, elapsed time is shown in seconds, updated every 0.1 s.

### Chat panel

- **Approval:** the action row inside the panel appears while a plan is on the map.
  - **Approve plan** records the approval (the receipt must pass the gate), downloads the Excel execution plan and shows a short confirmation ("Plan approved and the Excel file was downloaded"). The button then reads "Plan approved", and the chat card's status pill turns green in place, so the chat keeps its scroll position.
  - **Excel** downloads the approved plan's workbook again.
  - **X** removes the result and its request from the chat, clears the drawn zone and the plan layers from the map, and re-selects the last drawing tool so a new zone can be drawn straight away.
  - **Download again:** every approved card in the chat history also shows a small "Excel" download link next to its approved pill.
- **Field execution plan (Excel):** one workbook in the UI language, `Rimth_Execution_Plan_EN_<timestamp>.xlsx` or `Rimth_Execution_Plan_AR_<timestamp>.xlsx`, written in the browser by a small dependency-free XLSX writer (`public/export/plan-export.js`), deflate-compressed. Six print-ready sheets:
  1. **Summary:** title band with the receipt ID, approval time (UAE time) and sector, then grouped sections (study, site conditions, expected results, construction and planting, water and schedule, simulation lab, verification). Contents: zone, area, groundwater depth, salinity, suitability, expected 5-year survival, sand drift and road-sand reduction, palm-frond fence length, estimated 5-year cost (AED), soil policy, ground preparation, seedling totals, planting windows, irrigation peak, weather window alerts, the best simulation-lab technique, and the SHA-256 receipt checksum.
  2. **Irrigation & weather schedule:** a dated plan starting on the approval day.
     - Next 16 days (live forecast for the zone): date and weekday, maximum temperature, wind and gusts, humidity, ET0, rain and rain probability, whether to irrigate, the recommended time, litres per seedling for the pulse, total m3 and m3 per species, and operational notes.
     - Rest of the year by month (NASA POWER climate normals): highest temperature, mean wind, humidity, monthly rain, irrigation pattern, recommended time, litres per seedling per day, total and per-species m3/day.
     - Volumes are the engine-verified irrigation ranges (litres per seedling per day by date and row), so totals match the receipt. Pulse days follow the plan's watering interval, and a pulse carries the water of the days since the last one. Seedlings are irrigated only from their species' planting window.
     - Declared field rules, printed on the sheet: dawn 04:30-06:00 at 40 C or more, 05:00-06:30 from 32 C, otherwise 06:00-08:00; 10 mm of rain replaces a pulse; 5 mm or a 70% chance postpones it to the next dry day; gusts of 45 km/h or more postpone it until after the storm.
  3. **Emergency plan:** a response matrix for the four crisis types the engine stress-tests (sand storm and strong wind, heat wave and drought, heavy rain and flash flood, high salinity or water outage). For each: early-warning indicator, immediate preventive actions, response during and after the event, materials and equipment, and the zone's current status from the 16-day forecast (for example, dated gust warnings above 45 km/h). The rationing level (30%) matches the engine's outage crisis, and the salinity row ranks the plan's species by the engine's salt-tolerance parameters.
  4. **Simulation lab:** advisory recommendations: the live weather and site data table, then the verified plan as a reference, the top techniques and the least suitable one, with effectiveness versus the standard layout, 5-year survival, sand stabilisation, water, whether each beats the verified plan, the change per criterion, and the scientific explanation. If the lab was not ready, the sheet says so.
  5. **Irrigation 5 years:** per row and year, litres per seedling per day, row m3/day, watering interval and pulse, and the rain-skip rule (pulse skipped after 10 mm of rain, in the every-two-weeks phase).
  6. **Seedlings GPS:** every seedling position drawn on the map (ID, row, species, role, latitude, longitude, spacing, daily water, notes), with a filter on every column. On large zones the map draws a display sample per plot, so each row's notes also state the plot's full engine seedling count.

  Formatting:
  - emerald header rows with bold white text and desert-gold section bands and accent lines;
  - columns auto-fitted to their content, with long text wrapped and row heights sized to it;
  - numbers stored as real numbers: percentages as `0.0%`, effectiveness as `+0.0%`, cubic metres and AED as `#,##0`, coordinates to 7 decimal places;
  - thin borders and zebra-striped rows, with frozen header rows on the long sheets;
  - ready to print: A4, fit to page width, header rows repeated on each page, page numbers in the footer.

  Arabic workbooks use right-to-left sheets. All plan values come from the verified study response; English files contain no Arabic text.
- **Scroll to the new result:** when a study finishes, the chat smoothly scrolls so that the top of the new result card (its recommendation card) sits at the top of the chat, instead of jumping to the bottom.
- **Hide AI:** a compact gold pill ("− Hide", tooltip "Hide AI panel") in the chat header hides the whole panel, leaving the map unobstructed. A matching "+ Show AI" pill takes the panel's corner until clicked. Map fitting ignores the hidden panel.

### Language

The dashboard opens in English; a header button switches to Arabic and the choice is stored in the browser. `public/i18n/i18n.js` translates rendered text on the client with an exact dictionary, message templates and OpenStreetMap road names (`public/i18n/en.json`). Free text that the dictionary cannot cover is translated by `/api/tr`, which rejects any translation that changes a number. In English mode the language model is asked to write its narration and answers in English directly, and multi-line replies are translated line by line. English mode is strict:
- matching ignores Arabic diacritics;
- short street names map to their OpenStreetMap English names;
- zone-study labels are written in English at the source;
- any name the dictionary still does not know is transliterated to Latin letters until the server translation arrives, so no Arabic letter is shown. Questions typed in English are translated to Arabic before they reach the engine's place and intent parser. The input field keeps a browser dictation microphone; there is no voice assistant.

## Liwa physics engine

The engine (`web/testrimth/snap/liwa/env.js` with `plants.js`, `species.js`, `plugins.js`, `strategies.js`) simulates daily physics for every planted batch over five years:

- **Terrain:** a 100 m grid built from real elevation, OpenStreetMap and a groundwater lens model (`build_grid.js`):
  - interdune sabkha with shallow, very saline water;
  - flanks with a fresher, deeper lens;
  - crests with deep dry sand.
- **Sand drift:** drift potential from hourly ERA5 winds, expressed as a **Fryberger drift index**. Burial applies on lee faces and root exposure on windward faces and crests. Vegetation and palm-frond fences reduce local drift, and stabilised sites protect sites downwind of them.
- **Water and salt:** a two-layer sandy soil with low field capacity and fast infiltration, plus a deep moisture store reached by deep-rooted natives. Capillary salt rise operates in sabkha, and leaching pulses remove salt.
- **Plant intelligence:** each species has a small neural policy controlling stomata, growth allocation and a stress signal; the manager network senses these alarms.
- **Phasing:** dune stabilisation first, then shade trees. Shade and cooling rewards for Ghaf and Samr unlock only on stabilised dunes.
- **Establishment irrigation and root-depth taper (sandbox, declared assumptions):**
  - every native species, including Arta, receives a drip floor for the first 150 days: 0.8-1.1 L/seedling/day for shrubs and grasses, 1.2-1.5 for trees (higher May-September);
  - the floor ramps linearly to zero by day 180;
  - after year 2, the network's drip dose is tapered until year 5, down to a factor of `1 - 0.65 x deepRoot`, so deep-rooted Ghaf and Samr drop the most;
  - salinity-leaching pulses stay a network decision driven by groundwater and soil salinity;
  - palms and flowering roadside shrubs keep their own irrigation floors.
- **Sandbox additions (declared assumptions, not part of the champion's training):**
  - biodegradable bio-binder spray;
  - flowering roadside species;
  - a low-salinity drip sub-line;
  - a seasonal planting calendar.

Note: the separate Python engine in `src/physics/sand_transport.py` implements a Bagnold-type flux for its own unit-tested module. The dashboard engine uses the Fryberger drift index described above.

## NEAT neuroevolution and the generation 8093 champion

- `snap/src/neat.js` is a dependency-free implementation of NeuroEvolution of Augmenting Topologies (Stanley and Miikkulainen, 2002). It includes speciation, historical innovation numbers, structural mutations, injected sense and decision nodes, and grace periods for young hidden cells.
- `snap/liwa/data/brain.json` stores the trained population state and the hall-of-fame champion. Generation **8093**, environment `liwa_desert_v1`, is the champion used by TestRimth. Every receipt records the genome's SHA-256 hash.
- `snap/src/brainenv*.js`, `sim.js`, `physics.js` and `nn.js` hold the training environments, the shared tree physics and a hand-written MLP with Adam.
- `snap/liwa/strategies.js` and `plugins.js` add a sandboxed layer of evolved formulas and physics plugins. Formulas are parsed into a validated AST from a whitelisted mini-language, so no free JavaScript is ever executed.

## GPU worker architecture

```
Windows PC (RTX 5060)                       Server (2 cores)
-------------------------------             ------------------------------------------
python -B -  (script piped from server)     GET  /testrimth/gpu/worker.py
CUDA_CACHE_DISABLE=1                        long-poll job queue (X-Worker version header)
stateless, RAM only, 0 files written  <---> task: sites, species, configs, scenarios, weather
stage 1 + stage 2 ranking (float16)         validates shape, ranges and selection rule
returns scores only                         full-engine verification, receipts, report
mode "canopy" (tr-gpu-4): downloads the     road and building filter, caches the blocks;
area's Esri tiles, detects tree crowns      any failure or timeout -> CPU detection
```

- **In-memory only.** The worker is piped into `python -B -` with `CUDA_CACHE_DISABLE=1` and `PYTHONDONTWRITEBYTECODE=1`. It writes no files on the PC.
- **Ranking only.** The worker returns rankings, never final numbers. The server rejects malformed or inconsistent results and falls back to the CPU.
- **Existing trees (`tr-gpu-4`).** For blocks of a study area that are not cached yet, the server can send a `canopy` task. The worker downloads the same satellite tiles itself, decodes them (torchvision, or Pillow if torchvision is missing) and runs a PyTorch port of `trees/detect.js`. On identical pixels the port returns exactly the same crowns as the JavaScript detector; small differences come only from the JPEG decoder. Blocks are processed in batches sized to the free GPU memory (up to 48), every step runs on the whole batch, crowns come back in one transfer per batch, the distance transform is replayed as a CUDA graph (used only after it matches the eager result at start-up), and tiles download while the GPU works. On a 92-block area with an RTX 5060 detection takes about 0.7 s on the GPU and about 2 s end to end, against about 8 s on the server CPU. The worker returns crown positions in block pixels; the server applies the usual road and building filter and caches the blocks. The worker announces the capability with the `X-Caps: canopy` header; older workers, offline workers, invalid answers and timeouts all fall back to the CPU detector. Belt trials and all verification stay on the exact server engine.
- **Authentication.** The worker authenticates with a per-installation token. The server generates it on first start in `web/testrimth/data/gpu_token`; that file is not committed.

Example launch (PowerShell, token and host are placeholders):

```powershell
$env:CUDA_CACHE_DISABLE="1"; $env:PYTHONDONTWRITEBYTECODE="1"
$env:TR_BASE="https://your-host/testrimth"; $env:TR_TOKEN="<worker token>"
(irm "https://your-host/testrimth/gpu/worker.py") | python -B -
```

## Verification gate and simulation receipts

Every job produces a `simulation_receipt` with a checksum. Before anything reaches the UI, the gate re-checks the receipt:

- marker and metric consistency;
- row and irrigation tables;
- the existing-canopy rule (at most 2% canopy around each plot);
- ground-preparation quantities;
- seedling layout:
  - pitch equals the engine spacing;
  - every seedling lies within 48.5 m of its plot centre;
  - every seedling is inside the drawn or locality boundary;
  - every seedling is outside building, road and sightline buffers.

A failed gate returns no result rather than an unverified one. Receipts are stored locally in `web/testrimth/data/receipts/` and are not committed.

## Data sources and the DEM GeoTIFF

| Data | Source | Licence | Committed |
|---|---|---|---|
| Roads, buildings, farms, locality boundary | OpenStreetMap (Overpass extract, Nominatim boundary) | ODbL 1.0 | Yes (`snap/liwa/data/raw/osm.json`, `data/localities.json`) |
| Hourly weather, drift potential | ERA5 via Open-Meteo | CC BY 4.0 | Yes (`snap/liwa/data/raw/`) |
| Elevation grid (100 m) | SRTM 30 m via OpenTopoData | Public domain | Yes (`snap/liwa/data/grid.json`) |
| Existing canopy (10 m) | Sentinel-2 NDVI median + ESA WorldCover 2021 | Copernicus / CC BY 4.0 | Derived only (`data/canopy/`) |
| Crest and slope model (30 m) | Copernicus DEM GLO-30 | Copernicus licence | Derived only (`data/dem/cop30_sector.f32`) |

The raw Copernicus GLO-30 tile (about 48 MB) is **not committed**. To regenerate the derived sector grid:

```bash
cd web/testrimth
curl -o data/dem/cop30_N23_E053.tif \
  https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N23_00_E053_00_DEM/Copernicus_DSM_COG_10_N23_00_E053_00_DEM.tif
node tools/dem_extract.js     # writes data/dem/cop30_sector.f32 and cop30_sector.json
```

## Getting started

**Dashboard (Node.js 18 or later, no npm install needed):**

```bash
cd web/testrimth
cp ../../.env.example .env      # optional; fill in only what you use
PORT=8399 node server.js        # serves http://127.0.0.1:8399/
```

The sandbox loads the champion and baseline on startup (about one minute on a two-core server). Without a GPU worker, every stage runs on the server CPU, which is slower but complete.

**GPU worker:** see [GPU worker architecture](#gpu-worker-architecture). It requires Python 3 with PyTorch and CUDA.

**Python engine:**

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
pytest -q
```

## Configuration

Copy `.env.example` and set only the values you need:

- `GROQ_API_KEY`: the language-model narrator. Without it, a grounded deterministic reply is used.
- `TR_MODEL` / `TR_MODEL_FALLBACK`: the primary chat model and a comma-separated fallback list used when a model reaches its daily quota.
- `PORT`: the dashboard port.
- `TR_*`: optional scenario budgets.

Two files are created at runtime and must never be committed:

- `web/testrimth/data/gpu_token`: generated automatically.

## Python engine (src/)

The Python package is an independent, unit-tested engine for the same problem.

**Part 1, physics (`src/physics/`):**
- root-zone soil water balance (FAO-56 demand);
- salinity mass balance and FAO leaching requirement;
- Bagnold-type aeolian sand transport with vegetation sheltering;
- Darcy-Weisbach / Swamee-Jain pipe hydraulics, emitter law and pump energy.

**Part 2, planning (`src/planning/`):**
- **Spine-and-branch hydraulic topology:** wells at least 1,500 m apart, at most 3 pipes per node, no crossings, branches at 30 degrees or more.
- **Phased A -> B -> C masterplan:**
  - A: infrastructure first;
  - B: upwind pioneer windbreak belts;
  - C: sheltered infill once belts are established and water has arrived.
- **Shaped multi-criteria score:** combines hectares per km of pipe, shelterbelts and succession penalties.

See [`docs/architecture.md`](docs/architecture.md) for the Python blueprint, and [`docs/testrimth-architecture.md`](docs/testrimth-architecture.md) for the dashboard, engine, NEAT and GPU architecture.

## Repository layout

```
rimth/
├── README.md
├── .env.example
├── requirements.txt
├── docs/
│   ├── architecture.md              # Python engine blueprint
│   └── testrimth-architecture.md    # dashboard, Liwa engine, NEAT, GPU worker
├── src/                             # Python engine (physics, planning, stubs)
├── tests/                           # Python unit tests
└── web/
    ├── rimth/                       # landing page (static)
    └── testrimth/
        ├── server.js                # HTTP server, router, job queue, gate, display translation
        ├── evaluator.js             # sandbox worker: zones, configs, stages, receipts, layouts, lab runs
        ├── advisor.js               # evolutionary simulation lab: live context, techniques, fitness, explanations
        ├── places.js                # place gazetteer, road networks, locality boundaries
        ├── osm.js                   # roads, buildings, farms, clearance rules
        ├── tools/dem_extract.js     # GLO-30 GeoTIFF -> sector Float32 grid
        ├── data/                    # derived DEM, canopy rasters, localities.json
        ├── public/                  # map UI (index.html), Leaflet, brand, gpu/worker.py,
        │                            # i18n/, tour/, neural/, export/plan-export.js (Excel writer)
        └── snap/
            ├── liwa/                # Liwa engine, species, strategies, plugins, data, champion
            └── src/                 # NEAT, MLP, shared physics, training environments
```

## Roadmap

- [x] Liwa physics engine with Fryberger drift, groundwater lens, salinity and plant policies
- [x] NEAT neuroevolution with the generation 8093 champion
- [x] RTX GPU screening worker (RAM-only) with server-side verification and CPU fallback
- [x] Map dashboard with drawn zones, named roads, road networks and locality boundaries
- [x] Verification gate, simulation receipts and exact seedling geometry
- [x] Python Parts 1 and 2 (physics and phased planning)
- [x] Evolutionary simulation lab with live weather, climatology and soil context (advisory)
- [x] Instant receipt-based report and styled Excel execution plan
- [x] Side approval bar, dated irrigation and weather schedule, and emergency response plan in the Excel export
- [x] Desert Liquid Glass interface (desktop and mobile bottom sheet) and an eight-step how-it-works tour
- [x] Conversational chat mode, and road exposure detection with a length-aware road-protection target
- [x] Existing-tree detection on the GPU worker (batched, CUDA Graph) with automatic CPU fallback
- [x] 3D virtual walk with a one-way wind-tunnel wind shadow, in English or Arabic
- [ ] **Priority: larger native species catalogue** (more desert flora, from user feedback), keeping the current native balance
- [ ] **Future work: aesthetic point-cloud pipeline.** Generate 3D tree point clouds per species and growth stage. Use them to train an aesthetic layout objective with NEAT, scoring visual rhythm, canopy continuity and roadside composition. Render the planted corridors in 3D. Not implemented yet.
- [ ] Faster server verification (the two-core server is the bottleneck in multi-corridor mode)
- [ ] Calibration against field observations from Liwa plantings
- [ ] Additional localities beyond the Mzaira'a sector

## Assumptions and limitations

- The engine covers the Mzaira'a sector of Liwa only. Requests outside it are refused rather than extrapolated.
- Species parameters, costs and the sandbox additions are estimates and declared assumptions, not field measurements.
- Road width is not tagged in the OpenStreetMap extract; it is estimated from lanes or road class.
- The language model never produces coordinates or numbers; all figures come from the receipt.
- The simulation lab is advisory: it runs 4 scenarios per technique, fewer than the verified stages, and live data covers only the first 16 days of each five-year run. The engine does not model windbreak angle, so the lab compares windbreak types, not orientations.

## License

To be decided. Third-party data keeps its own licence (see [Data sources](#data-sources-and-the-dem-geotiff)). The JPEG decoder in `web/testrimth/trees/jpeg-decoder.js` comes from jpeg-js 0.4.4 (BSD-3-Clause, with Apache-2.0 parts); its licence text is beside it.
