# Greater Montreal Multimodal Transit Operating Cost & 2026 Fare Calculator

A focused, Montreal-only multimodal transit calculator merging **REM**, **STM Métro**, **STM Bus**, **STL Bus**, and **exo Bus** into a single unified routing graph (`12,861` stops, `477` lines) to estimate hypothetical per-mode operating costs and 2026 ARTM fares for any commute from **A to B**.

## Repository Structure

```text
montreal_transit/
├── index.html                      # Responsive UI with searchable A→B pickers & per-mode cost controls
├── package.json                    # ES module manifest
├── README.md                       # Documentation & local server instructions
├── src/
│   ├── main.js                     # Entry point, data loading, event bindings
│   ├── routing.js                  # Binary min-heap Dijkstra over 12,861-node multimodal graph
│   ├── fares.js                    # Per-mode operating cost calculator + 2026 ARTM fare rules
│   ├── map.js                      # Leaflet Canvas map with Esri basemap & mode-colored route legs
│   ├── ui.js                       # Stop search, KPI cards, mode breakdown, and destination matrix
│   └── styles.css                  # Custom map and scrollbar styles
└── data/
    └── montreal_multimodal.json    # Unified GTFS-derived graph (REM + STM + STL + exo)
```

## Running Locally

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000/`.

## Credits

Built with **Gemini** using official open GTFS schedules from STM, STL, exo, and ARTM.
