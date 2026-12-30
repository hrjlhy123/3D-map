# GeoEstate AI — WebGPU-Based 3D GIS Real Estate Dashboard

![Demo GIF Placeholder](./img/demo.gif)

*A demo GIF showing WebGPU building streaming, dashboard interaction, building selection, and the RAG market assistant can be placed here.*

GeoEstate AI is a browser-based 3D geographic information system that combines city-scale building visualization, real-time WebSocket streaming, WebGPU rendering, synchronized real-estate analytics, and an OpenAI-powered retrieval-augmented generation (RAG) assistant in one interface.

The map supports Seattle, Detroit, Phoenix, New York, Boston, Barcelona, and Tokyo. OpenStreetMap building footprints are organized into H3-indexed NDJSON tiles, tessellated with Earcut, streamed through WebSocket, and rendered with WebGPU. The dashboard uses simulated market data.

The integrated assistant can analyze the current map state, retrieve project-specific knowledge from an OpenAI Vector Store, and optionally search current public web sources. It keeps live application data, synthetic dashboard data, locally retrieved documents, and public information clearly separated.

**Live Demo:** https://www.hrjlhy.com/3D-map/

---

## Features

### WebGPU GIS

- WebGPU-based browser rendering for large-scale building visualization
- Batched indexed rendering with shared vertex, index, and building-ID buffers
- Incremental GPU uploads under a per-frame time budget
- Flat and extruded building geometry modes
- East-North-Up coordinate conversion from geographic coordinates
- Center-first geometry deployment for improved perceived responsiveness
- WebGPU hover picking with an offscreen `r32uint` interaction texture
- Persistent selected-building state with separate hover and selected colors
- Camera controls for zoom, pan, pitch transition, reset, and orbit rotation
- Lightweight environmental background using video-driven sky interpolation

### Spatial Streaming

- Node.js WebSocket streaming server
- H3-based spatial partitioning
- Bounding-box-driven tile selection
- Near-to-far tile ordering
- NDJSON line-by-line reading
- Earcut polygon tessellation
- Batched WebSocket payloads
- Basic backpressure handling with `bufferedAmount`

### Dashboard

- Four animated KPI cards:
  - Total Property Value
  - Average Property Price
  - Total Rental Revenue
  - Maintenance Cost
- Line, horizontal bar, and donut charts
- Zoom-driven synthetic KPI updates
- Flip-card display for full values
- Dashboard initialization after the first building begins entering the GPU pipeline

### AI Market Assistant

- OpenAI Responses API integration
- Intelligent request routing
- Direct conversational responses without unnecessary retrieval
- Local RAG through OpenAI `file_search`
- Public research through OpenAI `web_search`
- Live selected-building and map context
- Markdown-formatted answers rendered safely in the browser
- Detailed non-streaming processing indicators
- Web-search timeout fallback
- Clear separation of verified, synthetic, retrieved, and unknown information

---

## Interface Overview

### GIS Dashboard View

The main interface includes:

- a left-side KPI dashboard
- analytical charts
- the main WebGPU building canvas
- progress and runtime statistics
- map controls
- selected-building interaction
- an expandable AI assistant

### AI Market Assistant

The assistant is connected to the live application rather than being a static mockup.

It can receive:

- the user’s current question
- attached KPI cards
- current map bounding box
- camera distance and pitch
- selected-building ID
- OpenStreetMap ID
- H3 cell
- approximate building coordinates
- application-rendered height
- available property metadata

The current implementation is intentionally single-request oriented. It does not yet maintain a persistent multi-turn conversation history after each request.

---

## RAG Architecture

The assistant uses an intent router before selecting data sources.

```text
User Question
      |
      v
OpenAI Intent Router
      |
      +-------------------+-------------------+
      |                   |                   |
      v                   v                   v
   DIRECT               LOCAL               FULL
      |                   |                   |
OpenAI answer      OpenAI file_search   OpenAI file_search
without tools      against Vector Store       |
                                              v
                                      OpenAI web_search
                                              |
                                              v
                                   Combined final response
```

### Direct Mode

Used for:

- greetings
- thanks
- casual conversation
- general questions
- questions answerable directly from the supplied live map context

No local knowledge-base search or public web search is performed.

Example:

```text
User: Hi
Result: Direct OpenAI response
```

### Local RAG Mode

Used when the question requires project-specific information, such as:

- WebGPU rendering behavior
- H3 streaming
- building picking
- dashboard definitions
- synthetic KPI methodology
- project architecture

The request uses OpenAI `file_search` against the configured Vector Store.

Example:

```text
User: How does the WebGPU picking system work?
Result: Local project-document retrieval and answer
```

### Full Research Mode

Used when the question requires real-world or current public information, such as:

- the surroundings of a selected building
- possible address or parcel context
- nearby places
- current public records
- online verification
- real-world market or geographic context

The pipeline performs:

1. local file retrieval
2. public web search
3. final source-aware synthesis

Example:

```text
User: What is around the selected building?
Result: Live map context + local RAG + public web research
```

---

## Information Boundaries

The assistant distinguishes four types of information.

### 1. Live Map Data

Provided directly by the running application, including:

- selected GPU building ID
- OSM ID
- coordinates
- H3 cell
- rendered height
- available property tags
- camera context

This data reflects the application state, not necessarily authoritative property records.

### 2. Local RAG Data

Retrieved from uploaded project documents, including:

- project documentation
- dashboard data dictionary
- synthetic Seattle demonstration dataset
- implementation notes

### 3. Public Web Data

Retrieved at request time from public sources when full research is required.

Preferred source categories include:

- OpenStreetMap
- Seattle government
- King County
- authoritative local organizations
- established mapping services

### 4. Synthetic Dashboard Data

Dashboard KPI values are generated for demonstration purposes. They must not be treated as:

- verified Seattle market statistics
- actual building-level values
- investment advice
- official parcel or assessor records

---

## RAG Response Structure

For full building research, the assistant returns four sections:

```text
LIVE MAP DATA

LOCAL RAG DATA

WEB SEARCH DATA

COMBINED INTERPRETATION
```

This structure makes it clear:

- what the application directly knows
- what was found in uploaded documents
- what public sources indicate
- what remains unknown

The assistant is instructed not to invent:

- addresses
- owners
- prices
- rental revenue
- maintenance costs
- property types
- neighborhoods
- parcel records

---

## Non-Streaming Processing UI

The chat frontend does not currently use Server-Sent Events or streaming responses.

While a request is in progress, it rotates through truthful high-level states such as:

```text
REQUEST ANALYSIS
Reading your question and live map context...

CONTEXT EVALUATION
Checking the selected building, camera, and dashboard context...

SOURCE SELECTION
Choosing the appropriate response path...

INFORMATION PROCESSING
Processing relevant context and supporting information...

RESPONSE SYNTHESIS
Preparing a source-aware response...
```

These messages do not falsely claim that a local or public search has occurred before the server selects the request mode.

---

## Markdown Rendering

Assistant responses are returned as Markdown.

The frontend uses:

- `marked` for Markdown parsing
- `DOMPurify` for sanitization

This supports:

- headings
- bold text
- lists
- links
- inline code
- code blocks

External links open in a new tab with `noopener noreferrer`.

---

## Technical Stack

### Frontend

- HTML5
- CSS3
- JavaScript ES modules
- WebGPU
- WGSL
- Chart.js
- gl-matrix
- marked
- DOMPurify

### GIS and Streaming Backend

- Node.js
- `ws`
- `h3-js`
- `readline`
- NDJSON
- Earcut-based tessellation

### RAG Backend

- Express
- CORS
- OpenAI Node SDK
- OpenAI Responses API
- OpenAI Vector Store
- OpenAI `file_search`
- OpenAI `web_search`
- structured JSON-schema routing

### GIS Tooling

- OpenStreetMap
- GeoJSON
- H3
- GDAL / ogr2ogr
- QGIS
- Geofabrik regional extracts

---

## System Architecture

### 1. Data Layer

OpenStreetMap building data is filtered to the target area, converted into render-friendly structures, and partitioned into H3-indexed NDJSON tiles.

### 2. Streaming Layer

The WebSocket server receives:

```json
{
  "type": "start",
  "bbox": {
    "minLon": 0,
    "minLat": 0,
    "maxLon": 0,
    "maxLat": 0
  },
  "layer": "gis_osm_buildings_a_free_1",
  "res": 7
}
```

The server:

- pads the bounding box
- calculates intersecting H3 cells
- sorts cells near-to-far
- reads NDJSON files line by line
- tessellates building features
- batches features
- streams them to the client

### 3. Rendering Layer

The browser:

- requests a WebGPU adapter and device
- creates shared GPU buffers
- receives building batches
- sorts buildings center-first
- converts geographic coordinates to local ENU coordinates
- extrudes geometry
- incrementally uploads data
- renders all loaded buildings with batched indexed drawing

### 4. Interaction Layer

The interaction pass renders building IDs to an `r32uint` texture.

The frontend reads the pixel below the cursor and maps the GPU ID to building context containing:

- OSM ID
- H3 cell
- coordinate center
- rendered height
- available property metadata

### 5. Analytics Layer

Dashboard cards and charts update according to the current zoom level. These values are synthetic and exist to demonstrate synchronized GIS analytics.

### 6. AI Layer

The Express RAG server receives the question plus dashboard and map context, routes the request, invokes only the required tools, and returns a Markdown answer.

---

## Data Pipeline

### Offline Preprocessing

1. Download an OpenStreetMap regional extract
2. Inspect data in QGIS
3. Convert or filter layers with GDAL / ogr2ogr
4. Export the target area
5. Partition features into H3 cells
6. Save features as NDJSON tile files

### Runtime Streaming

1. Browser computes the current map bounding box
2. Browser opens the WebSocket connection
3. Browser sends a `start` request
4. Server selects H3 tiles
5. Server streams batched building geometry
6. Frontend queues received features
7. Frontend uploads geometry within a frame budget
8. WebGPU renders the growing scene

### Runtime RAG

1. User submits a question
2. Frontend captures live map and dashboard context
3. OpenAI router selects `direct`, `local`, or `full`
4. Local documents are searched only when required
5. Public web sources are searched only when required
6. The final Markdown answer is sanitized and displayed

---

## Project Structure

A simplified structure:

```text
3D-map/
├── css/
│   ├── style.css
│   ├── dashboard.css
│   └── chat.css
├── data_hex_tiles/
├── function/
│   ├── map.js
│   ├── dashboard.js
│   ├── chat.js
│   ├── rag_server.js
│   ├── tessellate_geojson.js
│   └── algorithm/
│       └── earcut.js
├── img/
├── shader/
│   ├── vertex.wgsl
│   ├── fragment.wgsl
│   └── interaction.wgsl
├── vid/
├── chat.html
├── index.html
├── package.json
└── README.md
```

---

## Environment Configuration

Create a local `.env` file in the project root:

```env
OPENAI_API_KEY=your_openai_api_key
OPENAI_VECTOR_STORE_ID=your_vector_store_id
OPENAI_MODEL=gpt-5.6
OPENAI_ROUTER_MODEL=gpt-5.6
OPENAI_TIMEOUT_MS=90000
RAG_PORT=3007
TILE_ROOT=./data_hex_tiles
PORT=8080
```

Never commit `.env`.

Recommended `.gitignore` entries:

```gitignore
.env
.env.*
!.env.example
```

An `.env.example` file may contain placeholder values only.

---

## OpenAI Vector Store

The local RAG pipeline expects an OpenAI Vector Store containing documents such as:

- project architecture documentation
- dashboard data dictionary
- synthetic demonstration dataset
- implementation notes

Set its ID in:

```env
OPENAI_VECTOR_STORE_ID=vs_example
```

The RAG server stops during startup when this value is missing.

---

## Installation

```bash
npm install
```

Key dependencies include:

```bash
npm install express cors openai ws h3-js marked dompurify
```

---

## Building data for seven cities

The city selector works in both renderers. The default Seattle entry reads the original Washington tiles. Open `/?city=seattle&dataset=study` to use the matching Seattle snapshot, or `/?city=detroit` for Detroit. The other city IDs are `phoenix`, `new-york`, `boston`, `barcelona` and `tokyo`. Switching cities preserves the renderer and dataset query parameters.

With the project dependencies installed, use Node.js 22.15+ and curl from the project root. The importer reads the building SHP and DBF members from dated Geofabrik ZIPs using HTTP byte ranges, verifies their CRCs and writes one GeoJSON feature per NDJSON line. It keeps polygon holes, multipart buildings, original attributes and the Seattle H3 r7 assignment by footprint bounding-box midpoint. It sorts each tile north to south, then west to east.

```bash
node tools/import-buildings.js detroit --snapshot 261228
node tools/import-buildings.js all --snapshot 261228
node tools/verify-buildings.js
```

The first command imports just Detroit. The second skips finished cities from that snapshot. Each city is staged separately before publication. Use a separate `TILE_ROOT` for a different snapshot. The importer deletes the downloaded member files after a successful import unless `--keep-cache` is set.

All seven archives report OSM data as of 2026-12-28T21:21:02Z. Each study extract uses a 30 × 30 km window around the classic map anchor in `function/cities.js`. Buildings are included by bounding-box midpoint, so the samples can cross municipal and regional boundaries. Geofabrik's regional extract limits the available data. The report includes the number of 1 km grid cells containing a building midpoint. This measures the spatial distribution of the extract.

| City | Geofabrik source | Building records | H3 tiles |
| --- | --- | ---: | ---: |
| Seattle | [Washington](https://download.geofabrik.de/north-america/us/washington.html) | 366,581 | 187 |
| Detroit | [Michigan](https://download.geofabrik.de/north-america/us/michigan.html) | 359,157 | 133 |
| Phoenix | [Arizona](https://download.geofabrik.de/north-america/us/arizona.html) | 373,691 | 174 |
| New York | [New York](https://download.geofabrik.de/north-america/us/new-york.html) | 624,170 | 120 |
| Boston | [Massachusetts](https://download.geofabrik.de/north-america/us/massachusetts.html) | 448,471 | 189 |
| Barcelona | [Cataluña](https://download.geofabrik.de/europe/spain/cataluna.html) | 173,874 | 132 |
| Tokyo | [Kantō](https://download.geofabrik.de/asia/japan/kanto.html) | 2,116,422 | 212 |

The seven sets occupy about 1.73 GiB. Each city's `summary.json` records its source, bounds, feature counts and import errors. The verifier checks the tile assignments, file sizes and Earcut output, then writes `data_hex_tiles/cities/comparison.json`. It compares both tile selection strategies against a full scan of the local extract using the same footprint bounding-box overlap rule.

### Browsing and study windows

In the classic dashboard, the six cities outside Seattle now load the area under the camera. Pan, zoom out or resize to stream additional buildings. At a map aspect ratio of 2.31 and the original maximum distance of 19,300 m, the request covers 28 × 13 km including a margin. The width depends on the canvas and the north and south margins differ because of the camera tilt. Pan stays inside the 30 × 30 km source extract. On unusually wide canvases the maximum distance adjusts to keep both far corners inside the extract. The client retains loaded areas until navigation or reload. A large Tokyo view can take time and substantial memory even with paged GPU buffers.

For the fixed study view use `?city=tokyo&dataset=study`. Its 16:9 request at 10,000 m and a 30° field of view covers approximately 9.53 × 5.36 km. Its default query selects overlapping H3 cells and filters by footprint bounds. Add `&coverage=classic` to use the original padded cell-center selection. Explicit index, trace, resolution 8, exact filtering, fixed side or upload experiments also keep single-window streaming. Seattle retains its original default tiles and camera. Mystery streams a smaller region around the camera.

### Cross-border buildings for browsing

The optional `neighbors` directory adds 156,350 records from [New Jersey](https://download.geofabrik.de/north-america/us/new-jersey.html) for New York and 94,986 from [Ontario](https://download.geofabrik.de/north-america/canada/ontario.html) for Detroit. The importer checks the snapshot and excludes OSM IDs already in the base city. Study requests never include these extra files. To regenerate the supplements after importing the matching base cities, run

```bash
node tools/import-buildings.js new-york detroit --neighbors --snapshot 261228
```

For an existing seven-city installation, transfer `data_hex_tiles/neighbors` alongside `data_hex_tiles/cities` and update the application code including the WebSocket server, browser modules and WGSL files. Keep each base and supplemental `summary.json` in place. The server checks their snapshot and as-of date before merging the tiles. Restart the GIS process and reload the page. The existing Seattle files and study extracts can stay where they are.

To reproduce the zoom checks locally, run `node tools/stream-benchmark.js overview` with Chrome available (set `CHROME_PATH` if needed). This writes screenshots and status records under `data_hex_tiles/overview-preview`. The Detroit check also selects a building in the expanded area and repeats an off-centre wheel zoom. The elapsed times include polling and a settling delay.

The server reads `TILE_ROOT/cities/<city>/gis_osm_buildings_a_free_1/r7/<h3>.ndjson`. The original Seattle path is `TILE_ROOT/gis_osm_buildings_a_free_1/r7/`. The default root is `data_hex_tiles`. Git ignores these datasets. For deployment, generate the tiles on the server or transfer the `cities` directory to the server's tile root and restart the updated backend.

Building data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the Open Database License. The free shapefiles supply building footprints and selected attributes. Both renderers can generate illustrative heights and architectural features. [Geofabrik format description](https://download.geofabrik.de/osm-data-in-gis-formats-free.pdf)

## Local Development

### 1. Start both backend services

After configuring `.env`, stop any separate GIS or RAG instances with Ctrl+C. From the project root run

```bash
npm run backend
```

This starts the GIS WebSocket at `ws://127.0.0.1:8080` and the RAG API at `http://127.0.0.1:3007/api/rag`. Ctrl+C stops both. The individual `npm run server` and `npm run rag` commands remain available for debugging.

### 2. Start the frontend in a second terminal

```bash
npx http-server -a 127.0.0.1 -p 8081 -c-1
```

Open [http://127.0.0.1:8081/](http://127.0.0.1:8081/) on the computer running the server. WebGPU requires a secure context. Browsers trust HTTP on loopback addresses, but block WebGPU on plain HTTP LAN addresses such as `192.168.x.x`. For other devices, use trusted HTTPS with secure WebSocket and API proxies. Keep server credentials and `.env` outside any publicly served directory.

---

## Production Reverse Proxy

Example Nginx configuration:

```nginx
location /3D-map/ws {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    proxy_buffering off;
}

location /api/rag {
    proxy_pass http://127.0.0.1:3007/api/rag;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_read_timeout 120s;
}
```

The production WebSocket URL should resolve to:

```text
wss://your-domain.example/3D-map/ws
```

---

## Running Services in the Background

Example:

```bash
nohup node function/tessellate_geojson.js \
  > websocket.log 2>&1 &

nohup npm run rag \
  > rag.log 2>&1 &
```

Check ports:

```bash
sudo ss -ltnp | grep ':8080'
sudo ss -ltnp | grep ':3007'
```

View logs:

```bash
tail -f websocket.log
tail -f rag.log
```

For long-term deployment, a process manager such as PM2 or a `systemd` service is preferable.

---

## Camera and Navigation

The camera controller supports:

- wheel-based zoom
- mouse drag panning
- zoom-at-cursor behavior
- zoom-dependent pitch transition
- automatic field-of-view adjustment
- reset
- cinematic orbit mode

The interface transitions from a high-altitude GIS overview into a lower-angle 3D perspective as the user zooms closer.

---

## Building Selection

Each rendered building receives a GPU-side integer ID.

The application stores a mapping from that ID to contextual metadata:

```js
{
  buildingId,
  gpuId,
  osmId,
  h3Cell,
  longitude,
  latitude,
  propertyType,
  heightMeters,
  neighborhood
}
```

Hover and clicked selection use separate values in the interaction uniform:

```text
u32[0] = hovered building
u32[1] = selected building
```

The selected building is exposed through:

```js
window.selectedBuilding
```

Choose **Ask about this building** to attach a snapshot of that building to the message composer. The attachment can be combined with charts and KPIs. Removing it leaves the draft intact. The RAG API receives building details only when the message includes that attachment.

### Street-level architecture

Nearby exterior walls use instanced geometry for glazing, projecting sills, frames, entrances, canopies and occasional balconies. The facade layouts, materials, lights and rendered heights are illustrative. They do not establish the actual features or occupancy of an OSM building. Each component shares its parent building's picking ID.

The renderer indexes wall spans in local metre coordinates and builds a bounded set of nearby components as the camera descends. The overhead view uses the base meshes alone.

Four six-bit selections derived from the building's OSM ID (or footprint) keep the design stable when zooming or reloading. The detail generator combines 64 window designs (8 sash patterns × 8 window heads), 64 entrances (4 door types × 4 landings × 4 covers), 64 balcony designs (8 infills × 4 rail profiles × 2 decks) and 64 trim combinations (4 sills × 4 hoods × 4 shutter options). Narrow openings omit shutters that would overlap adjacent windows. Balcony doors omit projecting sills. Window light and blinds vary by wall, floor and bay.

Upper floors share a fixed window pitch per building. Ground floors can follow that grid or use storefronts, a wide lobby or a side entrance. Ordinary window panes carry one of 64 stable interior layouts at every graphics quality. Nearby rooms render detailed fixtures and furniture, while lower quality and distant windows use two inexpensive parallax planes for the back wall and furnishings. Contrast falls as a pane approaches a single pixel or reflects the sky at a grazing angle. These simulated interiors use the existing 48-byte facade instances and require no room textures.

At street level, a depth-based blur gently softens distant buildings between 30 and 105 metres. It reuses the building depth texture and uses one temporary color texture at the canvas render resolution. The blur fades out as the camera rises and the color texture is released at 62 metres of elevation.

### Asphalt, pavement and wall relief

The asphalt remains a CSS projection under the transparent WebGPU canvas. A worker uses [relaxed cone stepping](https://developer.nvidia.com/gpugems/gpugems3/part-iii-rendering/chapter-18-relaxed-cone-stepping-relief-mapping) and binary refinement to bake directional self-shading for the asphalt aggregate. A world-coordinate hash varies the position of the aggregate and blends adjacent patches with a common mask across all three depth layers. Two scales of weathering break up the colour. Returning to a location at the same quality reproduces the same surface.

CSS projects the asphalt at 0, 3 and 6 mm using the map camera. The renderer keeps a moving grid of 30 eight-metre squares, reuses overlapping squares on a pan and regenerates only new or resized squares. Building shadows fall on the road through a WebGPU overlay.

WebGPU draws raised concrete paving in the same depth pass as the buildings. A worker merges 2.8 m bands around nearby exterior walls and estimates street directions from whole blocks and the gaps between them. It fits straight curbs along each frontage, preserves deep access lanes and joins the straight sections with tangent arcs up to 3.6 m in radius. Earcut triangulates the resulting pavement. The 144 m square patch follows the camera in 16 m increments and considers another 56 m on each side when fitting streets. Its 8.5 cm thick slab has an 18 cm curb with a 2.5 cm bevel. The layout is approximate, especially around isolated buildings and irregular intersections. This effect uses no road data, surveyed lot lines or zoning setbacks. Static deployments must serve `node_modules/earcut/src/earcut.js` alongside the existing browser dependencies.

Near the camera, the paving shader traces relaxed cones and refines the first intersection with a binary search. Directional mip selection helps keep the beveled joints visible at street level. A 128 × 128 texture stores depth, cone ratios and normals for 1.28 m slabs with up to 28 mm of apparent relief. A second single-channel texture adds exposed aggregate and mottling to the slabs and curb. Both textures use about 107 KiB including mipmaps. Higher tiers add short self-shadowing rays in the joints. The materials use world coordinates and fade to filtered normals and colour in the distance.

Exterior walls use parallax occlusion mapping with up to 3 cm of simulated relief. Each footprint ring fits a whole number of roughly 2.4 m repeats to its perimeter, so adjacent walls share texture coordinates at each corner. The running distance uses the spare Z normal component on vertical walls. Near walls reconstruct the light-space depth across neighbouring shadow texels before comparing heights to prevent horizontal shadow bands. Each OSM building or fallback footprint selects one of 32 patterns across brick, stone, concrete, siding, metal, ceramic, boards and render. Roofs, glazing and other facade components retain their own finishes.

The 32 base wall patterns occupy 2.67 MiB including mipmaps. Balanced and High add a shared 4096 × 4096 single-channel detail texture, generated on the GPU and sampled at the parallax hit. Each family has its own grain orientation, scale and strength. The texture consumes roughly 21.33 MiB with nine mip levels and is released at high altitude or on a switch to a lower tier. The renderer packs the material index in the five upper bits of the existing vertex ID. No additional per-building buffers or image downloads are needed.

**Graphics settings → Manual → Ground & wall relief** overrides the preset for these surfaces. Basic uses one asphalt layer and wall normal maps. Low, Balanced and High increase ground resolution and the search budget for paving and walls. The raw CSS canvas pixels for asphalt total about 4.2, 15, 35.2 and 50.6 MiB respectively, excluding browser compositing and temporary buffers. Zooming out releases the road grid and the local paving vertex and index buffers.

### Mystery renderer

Choose **Mystery** in Graphics settings to open the separate WebGPU renderer. Switching between Mystery and Auto or Manual reloads the page so the active renderer owns the canvas and GPU device. Mystery starts near the selected city's street-view anchor. The walking button lowers the camera to street level, right-drag rotates the view, and Reset returns to the starting view.

Mystery draws pavement, curbs, buildings, streetscape objects, and sky in WebGPU. It places imagined facades, interiors, street furniture and roadway details around the imported building footprints. A module worker requests a bounded viewport from the existing building WebSocket and replaces the region as the camera moves. Near the camera it generates trees with individual leaves and cars with shaped bodies and wheel arches. Lower-detail models cover the rest of the street.

Mystery uses metallic-roughness PBR with GGX direct light and image-based lighting from the same scene-linear HDR photo used by the visible sky. The photo's sun is aligned with the directional light and shadow maps. The packed, 2048-pixel-wide HDR hemisphere loads from this project in Mystery mode. The animated procedural sky is the fallback. Photo by Greg Zaal and Jarod Guest under CC0. [Poly Haven HDRI](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky)

The renderer spreads nearby cubemap captures across several frames and crossfades completed captures using the same two textures. It caches separate GGX roughness levels and diffuse irradiance. Local reflections use capture depth for parallax correction and transition to the global sky as the local probe loses coverage. Vehicle paint layers a dielectric clearcoat over the base material, with Fresnel transmission reducing the energy that reaches the base. Geometric normal variance broadens undersampled highlights on paint and glass. Brick and stone use POM at street-level distances, fading into normals from the same height field. Asphalt and concrete retain procedural detail normals and roughness.

The scene renders to a linear RGBA16F target, then presents with the [ACES filmic curve fit](https://knarkowicz.wordpress.com/2016/01/06/aces-filmic-tone-mapping-curve/) and sRGB output. Balanced and High use a texel-snapped 2048² shadow cascade near the camera, blended into a cached 1024² far shadow map. Nearby foliage uses the same alpha-tested leaf silhouette in the color and shadow passes. PCF adjusts the penumbra with the estimated separation between an occluder and its receiver. At street level, Balanced and High use half-resolution, depth-aware SSAO on indirect light. A cached contact map helps ground nearby buildings and street furniture.

At street level, SSGI traces short diffuse rays against the existing depth buffer and samples the linear HDR scene. When a local probe is available, SSGI adds the bounded excess radiance over the diffuse light already represented in the probe. Selective SSR uses the glossy materials marked in the HDR alpha channel. A confirmed SSR hit replaces the matching fraction of the environment response, and misses and off-screen rays retain IBL. Both passes render at half resolution and reconstruct normals from depth. The final pass applies the stronger of SSAO and cached contact occlusion to the diffuse indirect light. Near leaves use a thin-sheet transmission term modulated by the sun shadow map.

Balanced and High can resolve jittered frames with temporal anti-aliasing. It reprojects history using the camera and scene depth and rejects it at disocclusions and camera cuts. Once a static view settles, Mystery can stop drawing until it needs another frame. Compact uses the direct presentation path. The Mystery lighting panel and Graphics settings expose independent TAA and near-wall POM switches alongside the lighting controls.

The Performance panel reports render cadence and resource allocations. On devices with WebGPU timestamp queries it samples GPU time for scene lighting, shadow updates, probe updates, screen-space effects, post-processing, and the temporal resolve. A cached update row means that the sampled frame reused the existing shadow or probe textures. POM runs in the scene shader and is included in the Scene lighting measurement.

Run `npm test` to check geometric uniqueness, room layouts, spacing, sizing, deterministic generation, picking, surface maps and overhead rendering.

---

## Performance

Example development-system resource usage:

- CPU: approximately 6%
- GPU: approximately 27%
- memory: approximately 600 MB

Actual results depend on:

- GPU
- browser
- viewport size
- number of loaded buildings
- geometry complexity
- WebSocket batch size
- GPU buffer allocation
- environmental rendering settings

---

## Limitations

Current limitations include:

- dashboard values are synthetic demonstration data
- selected-building height is application-rendered rather than surveyed
- public searches may not identify an exact building or parcel
- maintenance cost, ownership, valuation, and rental data are not inferred without evidence
- conversation history is not persistently maintained across requests
- some rendering and batching constants are experimental
- the project currently focuses mainly on buildings
- richer GIS layers are not yet integrated
- the application is a technical prototype rather than a production market-analysis platform
- outputs are not investment advice

---

## Future Improvements

- compact conversation-history support
- server-side sessions
- optional streamed RAG progress events
- parcel and assessor API integration
- additional authoritative GIS sources
- neighborhood and zoning layers
- road, transit, land-use, and demographic layers
- level of detail
- frustum and occlusion culling
- compute-shader spatial filtering
- GPU-driven indirect rendering
- real property-market datasets
- source cards and richer citations
- reusable WebGPU GIS modules

---

## Why This Project Matters

GeoEstate AI demonstrates how browser-native GPU rendering, spatial streaming, interactive analytics, and retrieval-augmented AI can work together in a single web application.

The project goes beyond a traditional map viewer by connecting:

- real-time map state
- GPU-rendered building geometry
- synthetic analytical dashboards
- project-specific document retrieval
- current public research
- source-aware AI explanations

It serves as a practical exploration of how WebGPU and RAG can support future browser-based GIS, digital-twin, and real-estate intelligence systems.
