# Crowded Low Earth Orbit: Space Debris and Orbital Safety — Report Summary

> **Course**: Data Exploration and Visualization (DSAA5024)  
> **Reference Framework**: Tamara Munzner, *Visualization Analysis and Design* (2014)  
> **Repository**: `https://github.com/spacadreamer1/space-debris-vis.git`

---

## 1. Methodology (方法)

Our visualization system is designed and validated following Tamara Munzner’s **What–Why–How** framework and **Nested Model for Visualization Design and Validation** (Domain Situation → Data/Task Abstraction → Visual Encoding & Interaction Idiom → Algorithm).

### 1.1 Data Pipeline & Abstraction (`scripts/data_process.py`)
- **Raw Data Source**: CelesTrak Satellite Catalog (`satcat.csv`, **71,619** total historical records from October 1957 to December 2026).
- **Earth-Centered Filtering**: Excluded **430** heliocentric, lunar, and interplanetary objects (`ORBIT_CENTER != "EA"`), retaining **71,189** Earth-orbiting records.
- **Breakup-Date Correction (Key Data Integrity Fix)**: In SATCAT, fragmentation debris inherits the parent spacecraft’s `LAUNCH_DATE` rather than the actual fragmentation date. Without correction, Fengyun-1C debris (**3,532** fragments) would appear in 1999 instead of 2007, and Iridium 33 / Kosmos 2251 debris (**2,370** fragments) would appear in 1993/1997 instead of 2009. We re-indexed major fragmentation families (Fengyun-1C `2007-01-11`, Iridium 33 & Kosmos 2251 `2009-02-10`, Microsat-R `2019-03-27`, Kosmos 1408 `2021-11-15`) to their actual breakup dates.
- **Operational Status Classification**: Distinguished active payloads from non-operational hazards by excluding explicitly defunct payloads (`OPS_STATUS_CODE == "-"`) from `active_satellites` and grouping debris (`DEB`), rocket bodies (`R/B`), and defunct payloads as orbital hazards.
- **Physics-Based Imputation & Derived Metrics**:
  - Imputed missing `APOGEE`/`PERIGEE` values via Kepler’s third law ($a = \sqrt[3]{\mu (T / 2\pi)^2} - R_E$) when orbital period `PERIOD` was available.
  - Classified orbits into standard regimes: **LEO** (`< 2,000 km`), **MEO** (`2,000–35,000 km`), and **GEO** (`≥ 35,000 km`).
  - Computed circular orbital velocity ($v = \sqrt{\mu / (R_E + h)}$) and perigee-based atmospheric drag **decay estimates** (`Days–weeks` to `Indefinite (MEO/GEO)`).
- **Stratified Sampling & Payload Compression**: Generated three lightweight production JSON files totaling **1.00 MB** (`< 2 MB` budget):
  - `yearly_summary.json` (11 KB): 70 annual snapshots (1957–2026) of active satellites, debris, and LEO/MEO/GEO counts.
  - `events.json` (1.1 KB): Key historical orbital milestones and collision events.
  - `debris_sample.json` (1.04 MB): Deterministic stratified sample (`seed = 42`) of **3,499** currently in-orbit objects (~10% of 35,052 valid in-orbit Earth-centered objects), preserving proportional distributions across orbit regimes and object categories.

### 1.2 Narrative & Visual Encoding Architecture
- **Martini Glass Narrative Structure** (Segel & Heer, 2010):
  1. **Author-Driven Stage (Scrollytelling, `src/narrative/`)**: Built with `Scrollama.js` and `ECharts`. Guides readers through three historical phases (**1957–1990**, **2007/2009**, **2019–present**) with a sticky chart, zero-baseline Y-axis (preventing deceptive truncation), event annotations (`markArea` / `markLine`), and three interactive encoding toggles addressing Munzner’s **Effectiveness Principle** (Ch. 5):
     - *Stacked* (part-to-whole & total inventory),
     - *Separate* (common zero baseline for direct growth-rate comparison),
     - *By Orbit* (`LEO / MEO / GEO` temporal breakdown).
  2. **Reader-Driven Stage (Multi-View Explorer, `src/dashboard/`)**: Follows Shneiderman’s / Munzner’s **Overview First, Zoom and Filter, Details on Demand** mantra across three coordinated views:
     - **View 1 (2D Scatterplot + Aligned Marginal Altitude Density Histogram)**: Encodes `Inclination (°)` vs. `Altitude (km)` with rectangular brushing (`brushEnd` cross-filtering on both axes). The aligned 24-bin horizontal histogram directly resolves severe **overplotting** (Munzner Ch. 13 *Aggregate*) in dense LEO shells and uses full-row `axisPointer: "shadow"` tooltips for effortless inspection of sparse shells.
     - **View 2 (3D Orbital Shell Geometry, ECharts GL)**: Projects sampled objects onto a 3D Earth wireframe globe with logarithmic radial altitude compression and LEO (`2,000 km`) / GEO (`35,786 km`) equatorial reference rings. Following Munzner’s *No Unjustified 3D* guideline (Ch. 6), the 3D view is explicitly scoped to convey **spherical spatial geometry** (inclination shells and the equatorial GEO belt), while exact quantitative readings are delegated to Views 1 and 3.
     - **View 3 (Country / Operator Breakdown)**: Stacked horizontal bar chart of the Top 12 owners, supporting click-to-filter cross-highlighting.
     - **Details-on-Demand Modal**: Clicking any object mark opens an accessible telemetry dialog displaying NORAD ID, category, owner, orbit regime, perigee/apogee, inclination, velocity, and decay estimate.

### 1.3 Perceptual & Engineering Design
- **Color & Typography**: Deep-space dark canvas (`#070a10`) decoupling restrained slate/ice-white UI chrome from high-contrast, colorblind-friendly data hues (**Coral `#ff7875`** for debris/hazards vs. **Cyan `#36cfc9`** for active satellites). Paired `Inter` (editorial text) with `JetBrains Mono` (telemetry values and indices).
- **Engineering & Responsiveness**: Deduplicated sequential CDN loader (`src/shared/dependencies.js`) preventing ECharts/ECharts GL race conditions; WebGL fallback handling; full desktop and mobile portrait (`390×844`) responsive adaptation with automated Python unit tests (`scripts/test_data_process.py`) and live headless browser QA verification.

---

## 2. Key Results & Empirical Findings (结果)

### 2.1 Historical Evolution of Tracked Earth-Orbiting Objects (1957–2026)
From the processed SATCAT time series (`yearly_summary.json`):
- **Phase 1 — Early Accumulation (1957–1990)**: Tracked stock rose steadily from **2** objects in 1957 to **10,413** in 1990 (**1,418** active payloads; **8,995** debris/defunct objects).
- **Phase 2 — Catastrophic Fragmentation Spikes (2006–2009)**:
  - In **2007** (Fengyun-1C ASAT test), tracked debris jumped by **+3,637** in a single year (`12,462 → 16,099`).
  - In **2009** (Iridium 33–Kosmos 2251 collision), tracked debris surged by another **+2,377** (`15,723 → 18,100`), lifting total tracked objects from **14,754** (2006) to **20,551** (2009).
- **Phase 3 — Mega-Constellation Inflection (2019–2026)**:
  - Active satellites expanded nearly **4.8×** in seven years, from **3,989** (2019) to **19,061** (2026), surpassing debris/defunct objects (**16,323**) for the first time after 2023 (visible directly in the *Separate* line mode).
  - By 2026, **84.5%** of all tracked objects (**29,882 / 35,384**) reside in **LEO** (`MEO: 3,598`; `GEO: 1,904`).

### 2.2 Spatial & Operator Concentration (Explorer Findings)
From the stratified in-orbit sample (`debris_sample.json`, `n = 3,499`: `2,955` LEO, `360` MEO, `184` GEO):
- **Bimodal Altitude Stratification in LEO** (revealed by View 1’s marginal altitude histogram):
  - **400–500 km Shell (Active Mega-Constellation Band)**: **1,070** sampled active satellites vs. only **20** debris/defunct objects—heavily populated by commercial constellations operating in lower self-cleaning orbits (natural decay ~1–10 years).
  - **700–1,000 km Shell (Long-Lived Debris Hazard Zone)**: **713** sampled non-operational hazards (**609** debris, **65** defunct payloads, **39** rocket bodies) vs. only **48** active satellites. Because atmospheric drag is minimal at 800–1,000 km (decay estimates of **100–1,000 years**), fragments from the 2007 and 2009 events persist as long-term Kessler Syndrome catalysts.
- **Operator Dominance** (View 3): Three entities account for **88.9%** of sampled in-orbit objects—**US** (`1,815`, dominated by active LEO constellations), **CIS** (`660`, heavily debris/rocket bodies), and **PRC** (`635`, mixed debris and active spacecraft)—followed distantly by **UK** (`76`) and **FR** (`68`).

### 2.3 System Verification Results
- **Data Pipeline**: All 3 Python unit tests pass, validating non-Earth filtering, breakup-date re-indexing, and `< 2 MB` payload compliance.
- **Browser QA (Desktop & Mobile `390×844`)**: Verified zero console/WebGL errors, zero failed network requests, zero horizontal overflow, accurate cross-view linking/brushing across all 3 views, and accessible Details-on-Demand modals.

---

## 3. Limitations & Future Work (限制与改进方向)

1. **Synthetic Orbital Phase in 3D Projection**: SATCAT is a static catalog without live Two-Line Element (TLE) mean anomaly or Right Ascension of the Ascending Node (RAAN). View 2 therefore uses deterministic independent hashes for angular phase and logarithmic radial compression. While this accurately conveys inclination shells and the equatorial GEO belt, it does not represent instantaneous conjunction positions. Future work could ingest live CelesTrak GP/TLE ephemerides via SGP4 propagation.
2. **Trackable Size Cutoff (~10 cm)**: Public SATCAT records cover trackable objects roughly `≥ 10 cm` in LEO. Hundreds of thousands of lethal untrackable fragments (`1–10 cm`) are not represented in the catalog.
3. **Historical Operational End-of-Life Uncertainty**: SATCAT records `DECAY_DATE` and current `OPS_STATUS_CODE`, but does not record the exact historical year a satellite ceased functioning while remaining in orbit. Consequently, historical `active_satellites` counts reflect payloads not currently marked defunct (`-`) that were in orbit in a given year.
4. **Stratified Sampling vs. Full-Catalog Rendering**: The dashboard renders a ~10% stratified sample (`n = 3,499`) to maintain smooth interactive brushing and `< 2 MB` static web delivery. While proportions are preserved and transparently disclosed in the UI, rare individual objects may not appear in the sample. Future versions could adopt WebGL/deck.gl or server-side spatial indexing to render all 35,000+ objects interactively.
5. **Mobile 3D Touch Picking**: On narrow touchscreens, tapping individual `4.5px` points in ECharts GL `scatter3D` is difficult due to WebGL pixel-picking precision, continuous auto-rotation, and gesture contention with 3D orbit rotation. Details-on-Demand inspection on mobile is therefore best performed in the 2D scatter plot (View 1).

---

## 4. References (引用)

1. **Munzner, T.** (2014). *Visualization Analysis and Design*. A K Peters / CRC Press. (Primary theoretical framework: What–Why–How, Nested Model, Marks & Channels, Rules of Thumb, Faceting & Reduction).
2. **Segel, E., & Heer, J.** (2010). Narrative Visualization: Telling Stories with Data. *IEEE Transactions on Visualization and Computer Graphics (TVCG)*, 16(6), 1139–1148. (Martini Glass narrative structure).
3. **Shneiderman, B.** (1996). The Eyes Have It: A Task by Data Type Taxonomy for Information Visualizations. *Proceedings of the IEEE Symposium on Visual Languages*, 336–343. (*Overview first, zoom and filter, then details-on-demand*).
4. **Kessler, D. J., & Cour-Palais, B. G.** (1978). Collision Frequency of Artificial Satellites: The Creation of a Debris Belt. *Journal of Geophysical Research: Space Physics*, 83(A6), 2637–2646. (Theoretical foundation of the Kessler Syndrome).
5. **CelesTrak / Kelso, T. S.** (2026). *SATCAT: Satellite Catalog Data*. Retrieved from https://celestrak.org/satcat/search.php (Primary orbital object dataset).
6. **Li, D., Mei, H., Shen, Y., Su, S., Zhang, W., Wang, J., Zu, M., & Chen, W.** (2018). ECharts: A Declarative Framework for Rapid Construction of Web-Based Visualization. *Visual Informatics*, 2(2), 136–146. (2D/3D charting and WebGL visualization engine: Apache ECharts & ECharts GL).
7. **Goldenberg, R.** (2022). *Scrollama: Scrollytelling with IntersectionObserver*. Retrieved from https://github.com/russellsamora/scrollama (Scroll-driven narrative trigger library).
8. **ESA Space Debris Office** (2024). *ESA’s Annual Space Environment Report*. European Space Agency. (Domain context on LEO congestion, fragmentation events, and orbital decay lifetimes).
