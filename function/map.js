import { FacadeIndex, createFacadeRenderer } from "./facades.js";
import { ShadowCasters, createShadowLayout, createBuildingShadows } from "./building-shadows.js";
import { createAdaptiveQuality } from "./adaptive-quality.js";
import { createGraphicsSettings } from "./graphics-settings.js?v=2";
import { cities, cityId, studyBounds, viewBounds } from "./cities.js";
import { overviewExtent, overviewBounds, overviewPan, overviewZoomLimit, orbitExtent, compactPart, compactLayout, CityGeometry } from "./city-overview.js";
import { streamOptions } from "./stream-options.js";
import { startLog } from "./stream-log.js";
import { geometryWriter } from "./geometry-upload.js";
import { createGpuTimings } from "./mystery/gpu-timings.js";
import { BuildingDrawRanges } from "./building-draw-ranges.js";
import { createGround } from "./ground.js";
import { createPavement } from "./pavement.js";
import { createSurfaces, fitWallRing, loadSurfaceMaps, surfaceId } from "./surfaces.js";
import { mat4, vec3 } from "../node_modules/gl-matrix/esm/index.js";

const QUALITY_NAMES = ["Performance", "Low", "Balanced", "High"];
const RESOLUTION_DPR = [.64, .82, 1.1, 2];
const PIXEL_BUDGETS = [450_000, 850_000, 1_450_000, 3_100_000];
const params = new URLSearchParams(location.search);
const options = streamOptions(params);
const selectedCity = cityId(params.get("city"));
const city = cities[selectedCity];
const simulation = window.cityReconstruction;
const study = params.get("dataset") === "study";
const side = Number(params.get("side"));
const fixedSide = side >= 100 && side <= 20000;
// Keep benchmark queries, upload strategies and legacy Seattle on their
// original single-window path. Plain city browsing can grow as the camera moves.
const overview = selectedCity !== "seattle" && !study && !fixedSide &&
    !options.request.trace && !options.request.index && !options.request.exact &&
    options.request.res === 7 && !params.has("upload") && !params.has("compare") &&
    options.request.coverage === "viewport";
// A simulation has a fixed study query but reuses the paged overview mesh.
const compact = overview || Boolean(simulation);
const loadingMessage = `Loading ${city.name.split(",")[0]} buildings…`;

function graphicsProfile(preferences, autoLevel) {
    const level = preferences.mode === "manual" ? preferences.preset : autoLevel;
    const preset = { resolution: level, facades: level, surfaces: level, shadows: level, blur: level >= 2, sky: level };
    return preferences.mode === "manual" ? { ...preset, ...preferences.effects } : preset;
}

"use strict";
let canvas, ready = {
    GPU: false,
    stream: false,
    buildings: false
}

window.currentMapBbox = null;
window.currentCameraDistanceMeters = null;
window.selectedBuilding = null;

function startMap() {
    const status = document.getElementById("mapStatus");
    const statusText = document.getElementById("mapStatusText");
    const retry = document.getElementById("retryMap");
    const progress = document.getElementById("progress");

    retry?.addEventListener("click", () => window.location.reload());

    function reportStatus(state, message, fraction = null) {
        if (status) {
            status.hidden = state === "ready";
            status.dataset.state = state;
        }
        if (statusText && statusText.textContent !== message) statusText.textContent = message;
        if (retry) retry.hidden = state !== "failed";
        if (progress) {
            progress.hidden = fraction === null || state !== "loading";
            progress.style.width = fraction === null ? "0%" : `${fraction * 100}%`;
        }
    }

    if (!window.isSecureContext) {
        const localLink = document.getElementById("localMapLink");
        const onLan = /^(?:10\.\d+|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(location.hostname);
        if (localLink && location.protocol === "http:" && onLan) {
            const local = new URL(location.href);
            local.hostname = "127.0.0.1";
            localLink.href = local.href;
            localLink.textContent = local.origin + local.pathname;
            localLink.hidden = false;
            reportStatus("insecure", "WebGPU requires HTTPS on other devices. On the computer running the server, open the local address below.");
        } else {
            reportStatus("insecure", "WebGPU requires a secure connection. Use HTTPS or open the local server at 127.0.0.1.");
        }
        return;
    }

    if (!navigator.gpu) {
        reportStatus("unsupported", "This device or browser does not support WebGPU. Open the map in a browser with WebGPU enabled.");
        return;
    }

    reportStatus("loading", "Starting the 3D map…");
    initializeMap(reportStatus).catch((error) => {
        console.error("Map initialization failed:", error);
        reportStatus("failed", "The 3D map could not start. Try loading it again.");
    });
}

if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", startMap, { once: true });
} else {
    startMap();
}

async function initializeMap(reportStatus) {
    /* == Initialization == */
    canvas = document.querySelector("canvas#building");
    const context = canvas?.getContext("webgpu");
    const adapter = await navigator.gpu.requestAdapter();
    if (!context || !adapter) {
        reportStatus("unsupported", "WebGPU is unavailable on this device. Open the map in a browser with WebGPU enabled.");
        return;
    }

    const device = await adapter.requestDevice({
        requiredFeatures: options.request.trace && adapter.features.has("timestamp-query") ? ["timestamp-query"] : [],
        requiredLimits: { maxBufferSize: Math.min(512 * 1024 * 1024, adapter.limits.maxBufferSize) },
    });
    const gpuScene = simulation?.initGPU(device);
    const region = gpuScene?.region;
    const timings = options.request.trace ? createGpuTimings(device) : null;
    let trace;
    let firstFramePending = false;
    let completeFramePending = false;
    const format_canvas = navigator.gpu.getPreferredCanvasFormat();
    const alphaMode = "premultiplied";
    const adaptiveQuality = createAdaptiveQuality(3);
    let graphics;
    let graphicsChanged = false;
    let resizeMap;
    let syncSkyPlayback;
    let timingEpoch = 0;
    let measuredGPU = null;
    let lastGPUProbe = -Infinity;
    let gpuProbePending = false;
    const settings = createGraphicsSettings(applyGraphics);

    function clearGPUMeasurement() {
        timingEpoch++;
        measuredGPU = null;
        lastGPUProbe = -Infinity;
    }

    function resetTiming() {
        adaptiveQuality.reset();
        clearGPUMeasurement();
    }

    function applyGraphics(preferences = settings.preferences) {
        graphics = graphicsProfile(preferences, adaptiveQuality.level);
        if (simulation) graphics = { ...graphics, shadows:0, blur:false, facades:0, surfaces:0, sky:0 };
        graphicsChanged = true;
        canvas.parentElement.classList.toggle("map-simple-shadows", graphics.shadows === 0);
        resetTiming();
        resizeMap?.();
        syncSkyPlayback?.();
        settings.showLevel(preferences.mode === "auto" ? adaptiveQuality.level : preferences.preset);
    }
    applyGraphics();
    document.addEventListener("visibilitychange", resetTiming);

    function probeGPU(now) {
        if (gpuProbePending || now - lastGPUProbe < 180) return;
        lastGPUProbe = now;
        gpuProbePending = true;
        const epoch = timingEpoch;
        const started = performance.now();
        device.queue.onSubmittedWorkDone().then(() => {
            if (epoch !== timingEpoch || document.hidden) return;
            const ended = performance.now();
            measuredGPU = { at: ended, ms: ended - started };
        }).catch(handleGpuFailure).finally(() => { gpuProbePending = false; });
    }
    let fov, aspect, near, far
    let resizeCamera;
    let blurTarget;
    function releaseBlurTarget() {
        blurTarget?.color.destroy();
        blurTarget = null;
    }
    let gpuFailed = false;
    function handleGpuFailure(error) {
        if (gpuFailed) return;
        gpuFailed = true;
        console.error("WebGPU rendering failed:", error.message || error);
        reportStatus("failed", "The graphics device could not render the map. Try loading it again.");
    }
    device.lost.then(handleGpuFailure);
    device.addEventListener("uncapturederror", (event) => handleGpuFailure(event.error));

    /* == Data Preprocessing == */
    let GPUResources = {
        data: {
            pending: [],
            pendingHead: 0,
            rendering: {
                vertex: [],
                indices: [],
                vertexByteOffset: 0,
                indexByteOffset: 0,
                vertexIdByteOffset: 0,
            },
        },
        buffer: {},
        bindGroup: {},
        bindGroupLayout: {},
        bufferLayout: {
            vertex: {}
        },
        pipelineLayout: null,
        renderPipeline: {},
    }

    const geometryUsage = {
        vertex: GPUBufferUsage.VERTEX,
        indices: GPUBufferUsage.INDEX,
        vertexId: GPUBufferUsage.VERTEX,
    };
    function createGeometryBuffer(name, size) {
        return device.createBuffer({
            size,
            usage: geometryUsage[name] | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
        });
    }

    const cityGeometry = compact ? new CityGeometry(createGeometryBuffer,
        (buffer, offset, data) => device.queue.writeBuffer(buffer, offset, data)) : null;

    function ensureGeometryCapacity(name, usedBytes, additionalBytes) {
        const previous = GPUResources.buffer[name];
        const required = usedBytes + additionalBytes;
        if (required <= previous.size) return;
        if (required > device.limits.maxBufferSize) {
            throw new Error(`Map geometry exceeds the device's ${name} buffer limit`);
        }

        const size = Math.min(device.limits.maxBufferSize, Math.max(previous.size * 2, required));
        const expanded = createGeometryBuffer(name, size);
        if (usedBytes > 0) {
            const encoder = device.createCommandEncoder();
            encoder.copyBufferToBuffer(previous, 0, expanded, 0, usedBytes);
            device.queue.submit([encoder.finish()]);
        }
        GPUResources.buffer[name] = expanded;
        device.queue.onSubmittedWorkDone().then(() => previous.destroy(), handleGpuFailure);
    }

    {
        // buffer
        {
            GPUResources.buffer.camera = device.createBuffer({
                size: 128, // 2 x mat4x4 = 2 x 64 bytes
                usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
            })
            GPUResources.buffer.transform = device.createBuffer({
                size: 64, // 1 x mat4x4 = 64 bytes
                usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
            })
            GPUResources.buffer.identity = device.createBuffer({
                size: 64, // 1 x mat4x4 = 64 bytes
                usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
            })
            if (!compact) {
                GPUResources.buffer.vertex = createGeometryBuffer("vertex", 8 * 1024 * 1024);
                GPUResources.buffer.indices = createGeometryBuffer("indices", 2 * 1024 * 1024);
                GPUResources.buffer.vertexId = createGeometryBuffer("vertexId", 2 * 1024 * 1024);
            }
            GPUResources.buffer.interaction = device.createBuffer({
                size: 16, // 4 * u32
                usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
            })
            GPUResources.buffer.hover = device.createBuffer({
                size: 256, // ✅ 1x1 + bytesPerRow=256 的最小安全值
                usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
            })
        }

        // bindGroupLayout
        {
            GPUResources.bindGroupLayout.global = device.createBindGroupLayout({
                entries: [
                    ...(gpuScene?.layout ?? []),
                    {
                        binding: 0,
                        visibility: GPUShaderStage.VERTEX,
                        buffer: { type: `uniform` },
                    },
                    {
                        binding: 1,
                        visibility: GPUShaderStage.VERTEX,
                        buffer: { type: `read-only-storage` },
                    },
                    {
                        binding: 2,
                        visibility: GPUShaderStage.FRAGMENT,
                        buffer: { type: `uniform` },
                    },
                ]
            })
            GPUResources.bindGroupLayout.model = device.createBindGroupLayout({
                entries: [
                    {
                        binding: 0,
                        visibility: GPUShaderStage.VERTEX,
                        buffer: { type: `uniform` }
                    }
                ]
            })
            GPUResources.bindGroupLayout.node = device.createBindGroupLayout({
                entries: [
                    {
                        binding: 0,
                        visibility: GPUShaderStage.VERTEX,
                        buffer: { type: `uniform` }
                    }
                ]
            })
        }

        // bindGroup
        {
            GPUResources.bindGroup.global = device.createBindGroup({
                layout: GPUResources.bindGroupLayout.global,
                entries: [
                    ...(gpuScene?.binding ?? []),
                    {
                        binding: 0,
                        resource: {
                            buffer: GPUResources.buffer.camera,
                        }
                    },
                    {
                        binding: 1,
                        resource: {
                            buffer: GPUResources.buffer.transform,
                        }
                    },
                    {
                        binding: 2,
                        resource: {
                            buffer: GPUResources.buffer.interaction,
                        }
                    }
                ]
            })
            GPUResources.bindGroup.identity = device.createBindGroup({
                layout: GPUResources.bindGroupLayout.model,
                entries: [
                    {
                        binding: 0,
                        resource: {
                            buffer: GPUResources.buffer.identity,
                        }
                    }
                ]
            })
        }

        // bufferLayout
        {
            GPUResources.bufferLayout.vertex = {
                position: compact ? compactLayout : {
                    arrayStride: 24, // 3 x 4 x 2 bytes = 24 bytes
                    attributes: [
                        {
                            shaderLocation: 0,
                            offset: 0,
                            format: `float32x3`,
                        },
                        {
                            shaderLocation: 1,
                            offset: 12,
                            format: `float32x3`,
                        }
                    ]
                },
                id_building: {
                    arrayStride: 4,
                    attributes: [
                        {
                            shaderLocation: 2,
                            offset: 0,
                            format: `uint32`
                        }
                    ]
                }
            }
        }

        /* == Texture == */
        var texture = { depth: null, hover: null };

        /* == Window Resize == */
        {
            resizeMap = () => {
                if (gpuFailed) return;
                // Smooth roof edges on standard-density displays. Limit extra
                // sampling to small canvases and keep native high-DPI detail.
                const area = Math.max(1, canvas.clientWidth * canvas.clientHeight);
                const extraSampling = Math.min(1.5, Math.sqrt(1_600_000 / area));
                const dpr = Math.min(
                    RESOLUTION_DPR[graphics.resolution],
                    Math.sqrt(PIXEL_BUDGETS[graphics.resolution] / area),
                    Math.max(window.devicePixelRatio || 1, extraSampling)
                );
                const maxSize = device.limits.maxTextureDimension2D;
                const w = Math.min(maxSize, Math.max(2, Math.floor(canvas.clientWidth * dpr)));
                const h = Math.min(maxSize, Math.max(2, Math.floor(canvas.clientHeight * dpr)));

                if (texture.depth && canvas.width === w && canvas.height === h) return;

                resetTiming();
                canvas.width = w;
                canvas.height = h;

                context.configure({
                    device: device,
                    format: format_canvas,
                    alphaMode: alphaMode,
                });

                if (fov && aspect && near && far) {
                    resizeCamera(fov, w / h, near, far);
                }

                const w2 = canvas.width;
                const h2 = canvas.height;

                releaseBlurTarget();
                if (texture.depth) texture.depth.destroy();
                texture.depth = device.createTexture({
                    size: [w2, h2],
                    format: "depth24plus",
                    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
                });

                // pick r32uint
                if (texture.hover) texture.hover.destroy();
                texture.hover = device.createTexture({
                    size: [w2, h2],
                    format: "r32uint",
                    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
                });
            }
            addEventListener("resize", resizeMap);
            new ResizeObserver(resizeMap).observe(canvas);
            resizeMap();
        }
    }



    /* == Data Writing == */
    let matrix = {}, stats = {
        received: 0,
        processed: 0,
        lastIndex: -1,
        errors: 0,
    }, bbox = {
        minLon: null,
        minLat: null,
        maxLon: null,
        maxLat: null
    }

    const buildingContextByGpuId = new Map();
    const facadeIndex = new FacadeIndex();
    const shadowCasters = new ShadowCasters();
    const buildingDrawRanges = new BuildingDrawRanges();
    const viewProjection = mat4.create();

    // const ws = new WebSocket("ws://localhost:8080")
    // const wsProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    // const appBasePath = window.location.pathname.startsWith("/3D-map/") ? "/3D-map" : "";
    // const ws = new WebSocket(`${wsProtocol}//${window.location.host}${appBasePath}/ws`);
    const isLocal =
        window.location.hostname === "localhost" ||
        window.location.hostname === "127.0.0.1";

    const wsProtocol =
        window.location.protocol === "https:"
            ? "wss:"
            : "ws:";

    const appBasePath =
        window.location.pathname.startsWith("/3D-map/")
            ? "/3D-map"
            : "";

    const wsUrl = isLocal
        ? "ws://127.0.0.1:8080"
        : `${wsProtocol}//${window.location.host}${appBasePath}/ws`;

    const log = Object.fromEntries(Array.from(document.querySelectorAll("#log [data-stat]"),
        cell => [cell.dataset.stat, cell]));
    function reportGraphicsLevel() {
        if (!log.quality) return;
        const preferences = settings.preferences;
        const level = preferences.mode === "auto" ? adaptiveQuality.level : preferences.preset;
        log.quality.textContent = preferences.mode === "auto" ? `Auto · ${QUALITY_NAMES[level]}`
            : Object.keys(preferences.effects).length ? "Custom" : QUALITY_NAMES[level];
    }
    const writer = geometryWriter(options.upload, (name, offset, data) => {
        const before = trace && performance.now();
        device.queue.writeBuffer(GPUResources.buffer[name], offset, data);
        if (trace) trace.log.writeBufferMs += performance.now() - before;
    });
    let ws = new WebSocket(wsUrl);
    let streamCompleted = false;
    let streamFailed = false;
    let streamTimer;
    let streamFraction = null;
    let mapReady = false;
    let requestedExtent, desiredExtent;
    let expansionTimer;

    function failStream(message, error) {
        if (streamFailed || gpuFailed) return;
        streamFailed = true;
        clearTimeout(streamTimer);
        if (error) console.error("Building stream failed:", error);
        reportStatus("failed", message);
    }

    function monitorStream() {
        clearTimeout(streamTimer);
        streamTimer = setTimeout(() => {
            failStream("The building server took too long to respond. Try loading the map again.");
            ws.close();
        }, 30000);
    }

    {
        /* === Model Data === */
        ws.onmessage = (e) => {
            if (streamFailed || streamCompleted || gpuFailed) return;
            const arrival = trace?.elapsed();
            let msg;
            try {
                msg = JSON.parse(e.data);
                if (!msg || typeof msg !== "object") throw new Error("Invalid building stream message");
            } catch (error) {
                failStream("The building server returned an unreadable response. Try loading the map again.", error);
                ws.close();
                return;
            }
            monitorStream();

            if (msg.type === "feature") {
                handleFeature(msg);
                flushPoolToPending();
                return;
            }

            if (msg.type === "batch") {
                if (trace) trace.batch(msg, arrival, trace.elapsed() - arrival, new Blob([e.data]).size);
                if (Array.isArray(msg.features)) {
                    for (const feature of msg.features) handleFeature(feature);
                }
                flushPoolToPending();
                ready.stream = true;
                return;
            }

            if (msg.type === "error") {
                failStream("The building server could not load this area. Try loading the map again.", msg.message);
                ws.close();
                return;
            }

            if (msg.type === "status" && (msg.message === "started" || msg.message === "progress")) {
                if (Number.isFinite(msg.tiles) && msg.tiles > 0 && Number.isFinite(msg.tilesProcessed)) {
                    streamFraction = Math.min(1, Math.max(0, msg.tilesProcessed / msg.tiles));
                }
                reportStatus("loading", loadingMessage, streamFraction);
                return;
            }

            if (msg.type === "status" && msg.message === "stopped") {
                failStream("Building loading stopped. Try loading the map again.");
                return;
            }

            if (msg.type === "done" ||
                (msg.type === "status" && msg.message === "completed")) {
                clearTimeout(streamTimer);
                streamCompleted = true;
                if (trace) {
                    trace.log.server = msg.metrics;
                    trace.log.streamEndMs = trace.elapsed();
                }
                reportStatus("loading", "Drawing buildings…");
            }
        };

        function handleFeature(f) {
            if (!f || !Array.isArray(f.parts) || !f.parts.length) return;
            f._d2 = buildingDist2(f);
            pool.push(f);
            stats.received++;
            stats.lastIndex = f.index ?? stats.lastIndex;
            if (pool.length >= POOL_TARGET) flushPoolToPending();
        }
        // Preprocess data
        //// Pool sort (center-first rendering)
        let centerLon, centerLat
        const POOL_TARGET = 256;
        let pool = [];

        function buildingDist2(msg) {
            const p0 = msg?.parts?.[0];
            const data = p0?.data;
            if (!data || data.length < 2 || centerLon == null || centerLat == null) {
                return Number.POSITIVE_INFINITY;
            }

            const lon = data[0];
            const lat = data[1];

            const latRad = centerLat * Math.PI / 180;
            const metersPerDegLon = 111412.84 * Math.cos(latRad) - 93.5 * Math.cos(3 * latRad);
            const metersPerDegLat = 111132.92
                - 559.82 * Math.cos(2 * latRad) + 1.175 * Math.cos(4 * latRad);

            const dxMeters = (lon - centerLon) * metersPerDegLon;
            const dyMeters = (lat - centerLat) * metersPerDegLat;

            return dxMeters * dxMeters + dyMeters * dyMeters;
        }

        function flushPoolToPending() {
            if (pool.length === 0) return;

            // sort: near -> far
            if (params.get("order") !== "stream") pool.sort((a, b) => a._d2 - b._d2);

            for (const building of pool) GPUResources.data.pending.push(building);

            pool = [];
            scheduleUpload();
        }
        //// 2D building
        //// only one layer (z = z0), no walls, no ground, no normals.
        const part_flat = (part, z0 = 0) => {
            if (!Array.isArray(part.data) || part.data.length < 6) {
                throw new Error(`part.data must contain at least 3 points (>= 6 numbers).`)
            }
            if (!Array.isArray(part.indices) || part.indices.length < 3) {
                throw new Error(`part.indices must contain at least 1 triangle (>= 3 numbers).`)
            }

            const vertexCount = Math.floor(part.data.length / 2)

            const positions_and_normals = new Float32Array(vertexCount * 6)
            for (let i = 0; i < vertexCount; i++) {
                const lon = part.data[i * 2 + 0];
                const lat = part.data[i * 2 + 1];

                const ecef = lonLatHeightToECEF(lon, lat, z0);
                const [x, y, z] = ecefToENU(ecef, enuFrame);

                const o = i * 6
                positions_and_normals[o + 0] = x
                positions_and_normals[o + 1] = y
                positions_and_normals[o + 2] = z
                positions_and_normals[o + 3] = 0
                positions_and_normals[o + 4] = 0
                positions_and_normals[o + 5] = 1
            }

            // 直接复用 earcut 的三角形索引
            // const indices = new Uint32Array(part.indices)

            return {
                positions_and_normals,
                indices: new Uint32Array(part.indices),
                meta: {
                    vertexCount: vertexCount,
                    triangleCount: part.indices.length / 3,
                    z0,
                    mode: "flat",
                }
            }
        }

        // 3D Building DNA
        const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
        const lerp = (a, b, t) => a + (b - a) * t

        const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
        const cross3 = (ax, ay, az, bx, by, bz) => [
            ay * bz - az * by,
            az * bx - ax * bz,
            ax * by - ay * bx,
        ]
        const norm3 = (x, y, z) => {
            const len = Math.hypot(x, y, z)
            if (len < 1e-12) return [0, 0, 1]
            return [x / len, y / len, z / len]
        }
        const hashString32 = (str) => {
            let h = 2166136261 >>> 0
            for (let i = 0; i < str.length; i++) {
                h ^= str.charCodeAt(i)
                h = Math.imul(h, 16777619)
            }
            h ^= h >>> 13
            h = Math.imul(h, 1274126177)
            h ^= h >>> 16
            return h >>> 0
        }

        const seeded01 = (seed, tag = 0) => {
            let h = seed >>> 0
            h ^= Math.imul((tag + 1) >>> 0, 1597334677) >>> 0
            h ^= h >>> 15
            h = Math.imul(h, 2246822519)
            h ^= h >>> 13
            h = Math.imul(h, 3266489917)
            h ^= h >>> 16
            return (h >>> 0) / 4294967295
        }

        function createBuildingStyle(building) {
            // Some tiles contain multiple unnumbered buildings. Include the
            // footprint in the fallback so they do not all share one style.
            const key = String(building.id?.osm || building.parts[0].data.slice(0, 4).join(","));
            const seed = hashString32(key)

            const rawHeight =
                Number(building?.height) ||
                Number(building?.properties?.height) ||
                Number(building?.properties?.['building:height']) ||
                0

            const rawLevels =
                Number(building?.properties?.levels) ||
                Number(building?.properties?.['building:levels']) ||
                0

            let height = rawHeight
            if (!(height > 0)) {
                if (rawLevels > 0) height = rawLevels * 3.2
                else height = lerp(8, 34, seeded01(seed, 1))
            }

            height = clamp(height * lerp(0.9, 1.2, seeded01(seed, 2)), 6, 60)

            return { seed, height };
        }

        function part_extrude(part, STYLE, buildingId) {
            if (!part.data || part.data.length < 6 || !part.indices || part.indices.length < 3) {
                throw new Error("Missing building polygon or triangulation.");
            }
            const height = STYLE.height
            const vertexCount = Math.floor(part.data.length / 2)

            const positions_and_normals = []
            const indices = []

            const vertex_push = (x, y, z, nx, ny, nz) => {
                const index = positions_and_normals.length / 6
                positions_and_normals.push(x, y, z, nx, ny, nz)
                return index
            }

            const triangle_push_flat = (a, b, c) => {
                const ab = sub3(b, a)
                const ac = sub3(c, a)
                let [nx, ny, nz] = cross3(
                    ab[0], ab[1], ab[2],
                    ac[0], ac[1], ac[2]
                )
                    ;[nx, ny, nz] = norm3(nx, ny, nz)

                const ia = vertex_push(a[0], a[1], a[2], nx, ny, nz)
                const ib = vertex_push(b[0], b[1], b[2], nx, ny, nz)
                const ic = vertex_push(c[0], c[1], c[2], nx, ny, nz)
                indices.push(ia, ib, ic)
            }

            const triangle_push_flat_rev = (a, b, c) => {
                triangle_push_flat(a, c, b)
            }

            const ringENU = []
            const shadowBounds = [Infinity, Infinity, -Infinity, -Infinity];
            for (let i = 0; i < vertexCount; i++) {
                const lon = part.data[i * 2 + 0]
                const lat = part.data[i * 2 + 1]
                const ecef = lonLatHeightToECEF(lon, lat, 0)
                const [x, y, z] = ecefToENU(ecef, enuFrame)
                ringENU.push([x, y, z])
                shadowBounds[0] = Math.min(shadowBounds[0], x);
                shadowBounds[1] = Math.min(shadowBounds[1], y);
                shadowBounds[2] = Math.max(shadowBounds[2], x);
                shadowBounds[3] = Math.max(shadowBounds[3], y);
            }

            if (compact) {
                return compactPart(part, ringENU, height, shadowBounds, STYLE.seed,
                    simulation ? simulation.outline : (a, b) => facadeIndex.add(a, b, height, buildingId, STYLE.seed));
            }

            // =========================
            // ROOF (original, no random point)
            // =========================
            for (let k = 0; k < part.indices.length; k += 3) {
                const ia = part.indices[k + 0]
                const ib = part.indices[k + 1]
                const ic = part.indices[k + 2]

                const a = [ringENU[ia][0], ringENU[ia][1], height]
                const b = [ringENU[ib][0], ringENU[ib][1], height]
                const c = [ringENU[ic][0], ringENU[ic][1], height]

                triangle_push_flat(a, b, c)
            }

            // =========================
            // GROUND
            // =========================
            for (let k = 0; k < part.indices.length; k += 3) {
                const ia = part.indices[k + 0]
                const ib = part.indices[k + 1]
                const ic = part.indices[k + 2]

                const a = [ringENU[ia][0], ringENU[ia][1], 0]
                const b = [ringENU[ib][0], ringENU[ib][1], 0]
                const c = [ringENU[ic][0], ringENU[ic][1], 0]

                triangle_push_flat_rev(a, b, c)
            }

            // =========================
            // Planar walls provide a consistent mounting surface for facade components.
            // =========================
            const holeStarts = Array.isArray(part.holes) ? part.holes : []
            const ringStarts = [0, ...holeStarts]
            const ringEnds = [...holeStarts, vertexCount]

            for (let r = 0; r < ringStarts.length; r++) {
                const start = ringStarts[r]
                const end = ringEnds[r]
                if (end - start < 3) continue
                const firstWall = positions_and_normals.length;
                let perimeter = 0;

                for (let i = start; i < end; i++) {
                    const j = (i + 1 < end) ? (i + 1) : start

                    const p0 = ringENU[i]
                    const p1 = ringENU[j]

                    const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
                    const edgeLen = Math.hypot(dx, dy);
                    if (edgeLen < 1e-6) continue;
                    const nx = dy / edgeLen, ny = -dx / edgeLen;
                    const u = perimeter;
                    perimeter += edgeLen;
                    const a = vertex_push(p0[0], p0[1], 0, nx, ny, u);
                    const b = vertex_push(p1[0], p1[1], 0, nx, ny, perimeter);
                    const c = vertex_push(p1[0], p1[1], height, nx, ny, perimeter);
                    const d = vertex_push(p0[0], p0[1], height, nx, ny, u);
                    indices.push(a, b, c, a, c, d);
                    if (r === 0) facadeIndex.add(p0, p1, height, buildingId, STYLE.seed);
                }
                fitWallRing(positions_and_normals, firstWall, perimeter);
            }

            return {
                positions_and_normals: new Float32Array(positions_and_normals),
                indices: new Uint32Array(indices),
                meta: {
                    vertexCount: positions_and_normals.length / 6,
                    triangleCount: indices.length / 3,
                    height,
                    mode: "extrude",
                    seed: STYLE.seed,
                    shadowBounds,
                }
            }
        }

        // Building ID
        let gpuCounter = 0, nextId = 1;                 // 0 留给“空地”
        const keyToId = new Map();      // "238093236" 或 "gpu_0" -> u32 id

        // 输入 feature.id.osm（可能是 null/""）
        // 输出一个字符串 key：要么 "238093236" 要么 "gpu_0"
        function key_building_get(osmId) {
            const s = (osmId ?? "").toString().trim();
            if (s) return s;
            return `gpu_${gpuCounter++}`;
        }

        function id_building_get_create(key) {
            let id = keyToId.get(key);
            if (id) return id;
            id = nextId++;
            keyToId.set(key, id);
            return id;
        }
        // Deploy data
        let BUILDING_MODE = "extrude";
        function uploadGeometry() {
            const BUDGET_MS = 5;
            const t0 = performance.now();
            const data = GPUResources.data;

            while (data.pendingHead < data.pending.length) {
                if (performance.now() - t0 > BUDGET_MS) {
                    break;
                }

                const building = data.pending[data.pendingHead];
                data.pending[data.pendingHead++] = undefined;

                const rawCoordinates =
                    building?.parts?.[0]?.data ?? [];

                let buildingLongitude = null;
                let buildingLatitude = null;

                if (rawCoordinates.length >= 2) {
                    let lonSum = 0;
                    let latSum = 0;
                    const pointCount = Math.floor(rawCoordinates.length / 2);

                    for (let i = 0; i < pointCount; i++) {
                        lonSum += Number(rawCoordinates[i * 2]);
                        latSum += Number(rawCoordinates[i * 2 + 1]);
                    }

                    buildingLongitude = lonSum / pointCount;
                    buildingLatitude = latSum / pointCount;
                }

                const key_building = key_building_get(building?.id?.osm);
                // Older servers may ignore the exclusion box on a second request.
                if (compact && keyToId.has(key_building)) {
                    stats.processed++;
                    continue;
                }
                const id_building = id_building_get_create(key_building);
                if (simulation) simulation.record(key_building, id_building, building);
                if (BUILDING_MODE === "flat") {
                    building.parts = building.parts.map(p => part_flat(p, 0));
                } else {
                    const style = createBuildingStyle(building);
                    building.parts = building.parts.map(p => part_extrude(p, style, id_building));
                }

                buildingContextByGpuId.set(id_building, {
                    buildingId: key_building,
                    gpuId: id_building,

                    osmId: building?.id?.osm ?? null,
                    h3Cell: building?.id?.h3 ?? null,

                    longitude: buildingLongitude,
                    latitude: buildingLatitude,

                    propertyType:
                        building?.properties?.building ??
                        building?.properties?.type ??
                        building?.properties?.["building:use"] ??
                        null,

                    heightMeters:
                        building?.parts?.[0]?.meta?.height ??
                        building?.height ??
                        null,

                    neighborhood:
                        building?.properties?.neighborhood ??
                        building?.properties?.neighbourhood ??
                        null
                });

                if (trace) trace.log.offsets.push(buildingDrawRanges.total);
                for (const part of building.parts) {
                    if (compact) {
                        cityGeometry.add(part, surfaceId(id_building, part.meta.seed));
                        shadowCasters.add(part.meta.shadowBounds, part.meta.height);
                        data.rendering.vertexByteOffset += part.positions_and_normals.byteLength;
                        data.rendering.vertexIdByteOffset += part.meta.vertexCount * 4;
                        data.rendering.indexByteOffset += part.indices.byteLength;
                        continue;
                    }
                    const vertexCountReal = (part.positions_and_normals.byteLength / 24) | 0;
                    const idArray = new Uint32Array(vertexCountReal)
                    const indexArray = new Uint32Array(part.indices.length)
                    idArray.fill(surfaceId(id_building, part.meta.seed));

                    for (let i = 0; i < part.indices.length; i++) {
                        indexArray[i] = part.indices[i] + (GPUResources.data.rendering.vertexByteOffset / 24) | 0
                    }

                    ensureGeometryCapacity("vertex", data.rendering.vertexByteOffset, part.positions_and_normals.byteLength);
                    ensureGeometryCapacity("vertexId", data.rendering.vertexIdByteOffset, idArray.byteLength);
                    ensureGeometryCapacity("indices", data.rendering.indexByteOffset, indexArray.byteLength);

                    writer.add("vertex", data.rendering.vertexByteOffset, part.positions_and_normals);
                    if (part.meta?.vertexCount !== undefined && part.meta.vertexCount !== vertexCountReal) {
                        console.warn("vertexCount mismatch", vertexCountReal, part.meta.vertexCount, part.meta);
                    }
                    writer.add("vertexId", data.rendering.vertexIdByteOffset, idArray);
                    writer.add("indices", data.rendering.indexByteOffset, indexArray);

                    if (part.meta.shadowBounds) {
                        shadowCasters.add(part.meta.shadowBounds, part.meta.height);
                    }
                    buildingDrawRanges.add(part.meta.shadowBounds, part.meta.height, indexArray.length);
                    GPUResources.data.rendering.vertexByteOffset += part.positions_and_normals.byteLength
                    GPUResources.data.rendering.vertexIdByteOffset += idArray.byteLength
                    GPUResources.data.rendering.indexByteOffset += indexArray.byteLength
                }

                stats.processed++;
                if (trace) trace.log.uploadedIds.push(building.id?.osm ?? null);
            }
            cityGeometry?.flush();
            writer.flush();
            if (trace) trace.log.uploadMs += performance.now() - t0;

            if (data.pendingHead === data.pending.length) {
                data.pending.length = 0;
                data.pendingHead = 0;
            } else if (data.pendingHead >= 1024 && data.pendingHead * 2 >= data.pending.length) {
                data.pending = data.pending.slice(data.pendingHead);
                data.pendingHead = 0;
            }

            if (
                !ready.buildings &&
                stats.processed > 0 &&
                GPUResources.data.rendering.indexByteOffset > 0
            ) {
                ready.buildings = true;

                console.log("Start rendering first building!");

                const initialZoom = Number.isFinite(Number(window.zoom))
                    ? Number(window.zoom)
                    : 1400;

                // 保存状态，防止 dashboard.js 尚未完成加载
                window.__firstBuildingRendered = true;
                window.__firstBuildingRenderZoom = initialZoom;

                window.dispatchEvent(
                    new CustomEvent("map:first-building-rendered", {
                        detail: {
                            zoom: initialZoom,
                            processedBuildings: stats.processed,
                        },
                    })
                );
            }
        }

        // Geometry can keep advancing even when the browser throttles animation frames.
        // Each upload yields to pointer events and rendering after a short slice.
        let uploadScheduled = false;
        function scheduleUpload() {
            if (uploadScheduled || gpuFailed) return;
            uploadScheduled = true;
            setTimeout(() => {
                uploadScheduled = false;
                if (gpuFailed) return;
                try {
                    uploadGeometry();
                    if (GPUResources.data.pending.length) scheduleUpload();
                } catch (error) {
                    handleGpuFailure(error);
                }
            }, 0);
        }

        /* === Camera/Transform Data === */
        {
            {
                fov = 30 * Math.PI / 180
                aspect = canvas.width / canvas.height
                // Retain centimetre-scale depth separation at street-view distances.
                near = 0.5;
                far = region ? 160000 : 60000.0;
                matrix.projection = mat4.create()
                mat4.perspectiveZO(matrix.projection, fov, aspect, near, far)
                resizeCamera = (fov, aspect, near, far) => {
                    aspect = canvas.width / canvas.height;
                    mat4.perspectiveZO(matrix.projection, fov, aspect, near, far)

                    device.queue.writeBuffer(GPUResources.buffer.camera, 0, matrix.projection);
                }
            }
            let dist, eye, target, up
            {
                dist = 20000
                console.log(`dist: ${dist}`)
                eye = [0, 0, -dist]
                target = [0, 0, 0]
                up = [0, 1, 0]
                matrix.view = mat4.create()
                mat4.lookAt(matrix.view, eye, target, up)
            }
            {
                window.lonLatHeightToECEF = (lonDeg, latDeg, h = 0) => {

                    const lon = lonDeg * Math.PI / 180;
                    const lat = latDeg * Math.PI / 180;

                    const a = 6378137.0;                 // semi-major axis
                    const e2 = 6.69437999014e-3;         // eccentricity squared

                    const sinLat = Math.sin(lat);
                    const cosLat = Math.cos(lat);
                    const cosLon = Math.cos(lon);
                    const sinLon = Math.sin(lon);

                    const N = a / Math.sqrt(1 - e2 * sinLat * sinLat);

                    const x = (N + h) * cosLat * cosLon;
                    const y = (N + h) * cosLat * sinLon;
                    const z = (N * (1 - e2) + h) * sinLat;

                    return [x, y, z];
                }

                window.makeENUFrame = (lonDeg, latDeg, h = 0) => {
                    const origin = lonLatHeightToECEF(lonDeg, latDeg, h);

                    const lon = lonDeg * Math.PI / 180;
                    const lat = latDeg * Math.PI / 180;

                    const sinLon = Math.sin(lon), cosLon = Math.cos(lon);
                    const sinLat = Math.sin(lat), cosLat = Math.cos(lat);

                    // E, N, U basis in ECEF
                    const east = [-sinLon, cosLon, 0];
                    const north = [-sinLat * cosLon, -sinLat * sinLon, cosLat];
                    const up = [cosLat * cosLon, cosLat * sinLon, sinLat];

                    return { origin, east, north, up };
                };

                window.ecefToENU = (ecef, frame) => {
                    const dx = ecef[0] - frame.origin[0];
                    const dy = ecef[1] - frame.origin[1];
                    const dz = ecef[2] - frame.origin[2];

                    return [
                        dx * frame.east[0] + dy * frame.east[1] + dz * frame.east[2],   // x = east
                        dx * frame.north[0] + dy * frame.north[1] + dz * frame.north[2],  // y = north
                        dx * frame.up[0] + dy * frame.up[1] + dz * frame.up[2],     // z = up
                    ];
                };
            }
            let center
            const [lon0, lat0] = city.center;

            window.centerECEF = lonLatHeightToECEF(lon0, lat0, 0);
            window.enuFrame = makeENUFrame(lon0, lat0, 0);
            {
                matrix.transform = mat4.create()
                center = [0, 0, 0];
            }
            console.log(`eye: ${eye}, center: ${center}, dist: ${vec3.distance(eye, center)}, near: ${near}`)

            // Calculate the bbox
            {
                if (simulation) {
                    bbox = simulation.bounds;
                } else if (overview) {
                    requestedExtent = desiredExtent = overviewExtent(1400, aspect);
                    bbox = overviewBounds(city.center, requestedExtent);
                } else if (fixedSide) {
                    bbox = viewBounds(city.center, side / (2 * Math.tan(Math.PI / 12)), 1);
                } else {
                    bbox = study || selectedCity !== "seattle" ? studyBounds(city) : viewBounds(city.center, dist, aspect, fov);
                }

                window.currentMapBbox = { ...bbox };

                console.log(`bbox:`, bbox);
            }

            {
                centerLon = (bbox.minLon + bbox.maxLon) / 2;
                centerLat = (bbox.minLat + bbox.maxLat) / 2;
            }

            {
                device.queue.writeBuffer(GPUResources.buffer.camera, 0, matrix.projection)
                device.queue.writeBuffer(GPUResources.buffer.camera, 64, matrix.view)
            }
        }
    }

    /* == Shader == */
    async function loadShader(name, ...parts) {
        const sources = await Promise.all([name, ...parts].map(async part => {
            const version = ["vertex", "fragment", "interaction"].includes(part) ? "?v=2" : "";
            const response = await fetch(`./shader/${part}.wgsl${version}`);
            if (!response.ok) throw new Error(`Could not load the ${part} shader (HTTP ${response.status})`);
            return response.text();
        }));
        const code = sources.join("\n");
        return device.createShaderModule({ label: `${name} shader`, code: gpuScene ? gpuScene.shader(name, code) : code });
    }
    const [vertexShader, fragmentShader, interactionShader, facadeShader, compositeShader, shadowShader, pavingShader, surfaces] = await Promise.all([
        loadShader("vertex"),
        loadShader("fragment", "shadow-light", "wall"),
        loadShader("interaction"),
        loadShader("facade", "interiors", "furniture", "shadow-light"),
        loadShader("composite"),
        loadShader("shadow", "shadow-light"),
        loadShader("pavement", "paving-material", "shadow-light"),
        Promise.all([loadSurfaceMaps(), loadShader("wall-detail")]).then(([[tiles, walls], detailShader]) => ({
            walls: createSurfaces(device, walls, detailShader),
            ground: createGround(document.getElementById("ground"), tiles),
        })),
    ]);

    const compositePipeline = device.createRenderPipeline({
        label: "Building depth blur",
        layout: "auto",
        vertex: { module: compositeShader, entryPoint: "compositeVertex" },
        fragment: {
            module: compositeShader, entryPoint: "compositeMain",
            targets: [{ format: format_canvas }]
        },
    });
    const compositeSampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });

    {
        GPUResources.pipelineLayout = device.createPipelineLayout({
            bindGroupLayouts: [
                GPUResources.bindGroupLayout.global,
            ]
        })
    }

    gpuScene?.initLines(format_canvas, GPUResources.pipelineLayout);
    const shadowLayout = createShadowLayout(device);
    const colorLayout = device.createPipelineLayout({
        bindGroupLayouts: [GPUResources.bindGroupLayout.global, shadowLayout, surfaces.walls.layout],
    });
    const shadows = createBuildingShadows(device, shadowShader, colorLayout, shadowLayout, format_canvas, shadowCasters);
    const pavement = createPavement(device, pavingShader, format_canvas, GPUResources.bindGroupLayout.global,
        shadowLayout, surfaces.walls.eyeBuffer, facadeIndex, () => { needsRender = true; });

    {
        GPUResources.renderPipeline.model = device.createRenderPipeline({
            layout: colorLayout,
            vertex: {
                module: vertexShader,
                entryPoint: compact ? "compactMain" : "vertexMain",
                buffers: region?.buffers ?? [
                    GPUResources.bufferLayout.vertex.position,
                    GPUResources.bufferLayout.vertex.id_building,
                ]
            },
            fragment: {
                module: fragmentShader,
                entryPoint: compact ? "compactFragment" : "fragmentMain",
                targets: [{ format: format_canvas }]
            },
            primitive: {
                topology: `triangle-list`,
                frontFace: 'ccw',   // ✅ 关键
                cullMode: 'back',
            },
            depthStencil: {
                format: `depth24plus`,
                depthWriteEnabled: true,
                depthCompare: `less`,
            },
            multisample: {
                count: 1
            },
        })
        GPUResources.renderPipeline.interaction = device.createRenderPipeline({
            layout: GPUResources.pipelineLayout,
            vertex: {
                module: interactionShader,
                entryPoint: `vertexMain`,
                buffers: region?.buffers ?? [
                    GPUResources.bufferLayout.vertex.position,
                    GPUResources.bufferLayout.vertex.id_building,
                ]
            },
            fragment: {
                module: interactionShader,
                entryPoint: `fragmentMain`,
                targets: [{
                    format: `r32uint`
                }]
            },
            primitive: {
                topology: `triangle-list`,
                frontFace: 'ccw',   // ✅ 关键
                cullMode: 'back',
            },
            depthStencil: {
                format: `depth24plus`,
                depthWriteEnabled: false,
                depthCompare: "less-equal",
            }
        })
    }

    const facades = createFacadeRenderer(device, GPUResources.pipelineLayout, format_canvas, facadeShader, facadeIndex, colorLayout);
    let cameraEye;
    {
        ready.GPU = true
    }



    /* == Environmental Rendering (fast optical-flow-like version) == */
    {
        const video = document.getElementById("source_sky");
        const canvas = document.getElementById('sky');
        const ctx = canvas.getContext('2d');

        // ===== 参数 =====
        const VIDEO_RATE = 0.1;

        // 用很小的图做流场估计（几千像素级）
        const EST_W = 96;
        const EST_H = 54;

        // 用中低分辨率做插帧，然后再放大到全屏
        const INTERP_W = 320;
        const INTERP_H = 180;

        // 稀疏流场网格
        const FLOW_COLS = 12;
        const FLOW_ROWS = 7;

        // block matching 参数
        const SEARCH_RADIUS = 4;
        const PATCH_RADIUS = 2;

        // =================

        const smallCanvas = document.createElement('canvas');
        const smallCtx = smallCanvas.getContext('2d', { willReadFrequently: true });

        const interpCanvas = document.createElement('canvas');
        const interpCtx = interpCanvas.getContext('2d');

        const outCanvas = document.createElement('canvas');
        const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });

        let frameA = null;   // INTERP_W x INTERP_H 的 RGBA
        let frameB = null;
        let lumA = null;     // EST_W x EST_H 的亮度
        let lumB = null;

        let flowField = null;       // 当前段目标流场
        let smoothFlowField = null; // 平滑后的流场

        let segStartPerf = 0;
        let segDurationMs = 100;
        let lastMediaTime = -1;

        let ready = false;
        let lastRenderNow = 0;
        let skyPainted = false;
        let playPending = false;
        const skyVisible = () => canvas.style.display === "block" && !document.hidden;

        function resize2() {
            canvas.width = Math.max(2, Math.round(canvas.parentElement.clientWidth * .7));
            canvas.height = Math.max(2, Math.round(canvas.parentElement.clientHeight * .65));

            smallCanvas.width = EST_W;
            smallCanvas.height = EST_H;

            interpCanvas.width = INTERP_W;
            interpCanvas.height = INTERP_H;

            outCanvas.width = INTERP_W;
            outCanvas.height = INTERP_H;

            ctx.imageSmoothingEnabled = true;
            interpCtx.imageSmoothingEnabled = true;
            outCtx.imageSmoothingEnabled = true;
            smallCtx.imageSmoothingEnabled = true;
        }

        resize2();
        window.addEventListener('resize', resize2);

        let _zoom = window.zoom ?? 0;

        Object.defineProperty(window, "zoom", {
            get() {
                return _zoom;
            },
            set(v) {
                _zoom = v;

                window.currentCameraDistanceMeters = Number(v);
            }
        });

        function captureInterpFrame() {
            interpCtx.clearRect(0, 0, INTERP_W, INTERP_H);
            interpCtx.drawImage(video, 0, 0, INTERP_W, INTERP_H);
            return new Uint8ClampedArray(
                interpCtx.getImageData(0, 0, INTERP_W, INTERP_H).data
            );
        }

        function captureLumaSmall() {
            smallCtx.clearRect(0, 0, EST_W, EST_H);
            smallCtx.drawImage(video, 0, 0, EST_W, EST_H);
            const rgba = smallCtx.getImageData(0, 0, EST_W, EST_H).data;

            const lum = new Float32Array(EST_W * EST_H);
            for (let i = 0, j = 0; i < lum.length; i++, j += 4) {
                lum[i] = rgba[j] * 0.299 + rgba[j + 1] * 0.587 + rgba[j + 2] * 0.114;
            }
            return lum;
        }

        function clamp(v, min, max) {
            return v < min ? min : v > max ? max : v;
        }

        function sampleBilinearRGBA(frame, w, h, x, y, c) {
            x = clamp(x, 0, w - 1);
            y = clamp(y, 0, h - 1);

            const x0 = x | 0;
            const y0 = y | 0;
            const x1 = Math.min(w - 1, x0 + 1);
            const y1 = Math.min(h - 1, y0 + 1);

            const fx = x - x0;
            const fy = y - y0;

            const i00 = (y0 * w + x0) * 4 + c;
            const i10 = (y0 * w + x1) * 4 + c;
            const i01 = (y1 * w + x0) * 4 + c;
            const i11 = (y1 * w + x1) * 4 + c;

            const v00 = frame[i00];
            const v10 = frame[i10];
            const v01 = frame[i01];
            const v11 = frame[i11];

            const v0 = v00 + (v10 - v00) * fx;
            const v1 = v01 + (v11 - v01) * fx;
            return v0 + (v1 - v0) * fy;
        }

        function estimatePatchShift(a, b, w, h, cx, cy) {
            let bestDx = 0;
            let bestDy = 0;
            let bestScore = Infinity;

            for (let oy = -SEARCH_RADIUS; oy <= SEARCH_RADIUS; oy++) {
                for (let ox = -SEARCH_RADIUS; ox <= SEARCH_RADIUS; ox++) {
                    let score = 0;
                    let count = 0;

                    for (let py = -PATCH_RADIUS; py <= PATCH_RADIUS; py++) {
                        for (let px = -PATCH_RADIUS; px <= PATCH_RADIUS; px++) {
                            const x1 = cx + px;
                            const y1 = cy + py;
                            const x2 = x1 + ox;
                            const y2 = y1 + oy;

                            if (
                                x1 < 0 || x1 >= w || y1 < 0 || y1 >= h ||
                                x2 < 0 || x2 >= w || y2 < 0 || y2 >= h
                            ) continue;

                            const l1 = a[y1 * w + x1];
                            const l2 = b[y2 * w + x2];
                            score += Math.abs(l1 - l2);
                            count++;
                        }
                    }

                    if (count > 0) {
                        score /= count;
                        if (score < bestScore) {
                            bestScore = score;
                            bestDx = ox;
                            bestDy = oy;
                        }
                    }
                }
            }

            return { dx: bestDx, dy: bestDy };
        }

        function estimateFlowField(a, b) {
            const field = new Float32Array(FLOW_COLS * FLOW_ROWS * 2);

            for (let gy = 0; gy < FLOW_ROWS; gy++) {
                for (let gx = 0; gx < FLOW_COLS; gx++) {
                    const cx = Math.round((gx / (FLOW_COLS - 1)) * (EST_W - 1));
                    const cy = Math.round((gy / (FLOW_ROWS - 1)) * (EST_H - 1));

                    const shift = estimatePatchShift(a, b, EST_W, EST_H, cx, cy);

                    const idx = (gy * FLOW_COLS + gx) * 2;
                    field[idx] = shift.dx * (INTERP_W / EST_W);
                    field[idx + 1] = shift.dy * (INTERP_H / EST_H);
                }
            }

            // 简单平滑一下流场，减少抖动
            const smoothed = new Float32Array(field.length);
            for (let gy = 0; gy < FLOW_ROWS; gy++) {
                for (let gx = 0; gx < FLOW_COLS; gx++) {
                    let sumX = 0;
                    let sumY = 0;
                    let count = 0;

                    for (let oy = -1; oy <= 1; oy++) {
                        for (let ox = -1; ox <= 1; ox++) {
                            const nx = gx + ox;
                            const ny = gy + oy;
                            if (nx < 0 || nx >= FLOW_COLS || ny < 0 || ny >= FLOW_ROWS) continue;

                            const nidx = (ny * FLOW_COLS + nx) * 2;
                            sumX += field[nidx];
                            sumY += field[nidx + 1];
                            count++;
                        }
                    }

                    const idx = (gy * FLOW_COLS + gx) * 2;
                    smoothed[idx] = sumX / count;
                    smoothed[idx + 1] = sumY / count;
                }
            }

            return smoothed;
        }

        function sampleFlow(field, x, y) {
            const fx = (x / (INTERP_W - 1)) * (FLOW_COLS - 1);
            const fy = (y / (INTERP_H - 1)) * (FLOW_ROWS - 1);

            const x0 = Math.floor(fx);
            const y0 = Math.floor(fy);
            const x1 = Math.min(FLOW_COLS - 1, x0 + 1);
            const y1 = Math.min(FLOW_ROWS - 1, y0 + 1);

            const tx = fx - x0;
            const ty = fy - y0;

            const i00 = (y0 * FLOW_COLS + x0) * 2;
            const i10 = (y0 * FLOW_COLS + x1) * 2;
            const i01 = (y1 * FLOW_COLS + x0) * 2;
            const i11 = (y1 * FLOW_COLS + x1) * 2;

            const dx0 = field[i00] + (field[i10] - field[i00]) * tx;
            const dx1 = field[i01] + (field[i11] - field[i01]) * tx;
            const dy0 = field[i00 + 1] + (field[i10 + 1] - field[i00 + 1]) * tx;
            const dy1 = field[i01 + 1] + (field[i11 + 1] - field[i01 + 1]) * tx;

            return {
                dx: dx0 + (dx1 - dx0) * ty,
                dy: dy0 + (dy1 - dy0) * ty
            };
        }

        function buildInterpolatedFrame(now) {
            if (!ready || !frameA || !frameB || !smoothFlowField) return null;

            const out = new Uint8ClampedArray(INTERP_W * INTERP_H * 4);

            let t = (now - segStartPerf) / Math.max(1, segDurationMs);
            t = clamp(t, 0, 1);

            // smoothstep，过渡更柔和
            t = t * t * (3 - 2 * t);

            for (let y = 0; y < INTERP_H; y++) {
                for (let x = 0; x < INTERP_W; x++) {
                    const dst = (y * INTERP_W + x) * 4;
                    const f = sampleFlow(smoothFlowField, x, y);

                    const ax = f.dx * t;
                    const ay = f.dy * t;
                    const bx = f.dx * (t - 1);
                    const by = f.dy * (t - 1);

                    for (let c = 0; c < 3; c++) {
                        const va = sampleBilinearRGBA(frameA, INTERP_W, INTERP_H, x - ax, y - ay, c);
                        const vb = sampleBilinearRGBA(frameB, INTERP_W, INTERP_H, x - bx, y - by, c);
                        const v = va * (1 - t) + vb * t;
                        out[dst + c] = v < 0 ? 0 : v > 255 ? 255 : v;
                    }

                    out[dst + 3] = 255;
                }
            }

            return out;
        }

        function drawFrame(frame) {
            if (!frame) return;

            outCtx.putImageData(new ImageData(frame, INTERP_W, INTERP_H), 0, 0);

            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(outCanvas, 0, 0, canvas.width, canvas.height);
            skyPainted = true;
        }

        function resetWithCurrentFrame() {
            const full = captureInterpFrame();
            const small = captureLumaSmall();

            frameA = new Uint8ClampedArray(full);
            frameB = new Uint8ClampedArray(full);
            lumA = new Float32Array(small);
            lumB = new Float32Array(small);

            flowField = new Float32Array(FLOW_COLS * FLOW_ROWS * 2);
            smoothFlowField = new Float32Array(FLOW_COLS * FLOW_ROWS * 2);

            segStartPerf = performance.now();
            segDurationMs = 100;
            ready = true;
        }

        function onVideoFrame(now, metadata) {
            const mediaTime = metadata.mediaTime;
            video.requestVideoFrameCallback(onVideoFrame);
            if (!skyVisible() || graphics.sky === 0) return;
            if (graphics.sky === 1) {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                skyPainted = true;
                ready = false;
                return;
            }

            if (lastMediaTime >= 0 && mediaTime < lastMediaTime) {
                resetWithCurrentFrame();
                lastMediaTime = mediaTime;
                return;
            }

            const full = captureInterpFrame();
            const small = captureLumaSmall();

            if (!ready) {
                frameA = new Uint8ClampedArray(full);
                frameB = new Uint8ClampedArray(full);
                lumA = new Float32Array(small);
                lumB = new Float32Array(small);

                flowField = new Float32Array(FLOW_COLS * FLOW_ROWS * 2);
                smoothFlowField = new Float32Array(FLOW_COLS * FLOW_ROWS * 2);

                segStartPerf = performance.now();
                segDurationMs = 100;
                ready = true;
            } else {
                const dtSec = lastMediaTime >= 0 ? (mediaTime - lastMediaTime) : 0.1;
                segDurationMs = Math.max(1, dtSec * 1000 / VIDEO_RATE);

                frameA = frameB;
                lumA = lumB;

                frameB = new Uint8ClampedArray(full);
                lumB = new Float32Array(small);

                flowField = estimateFlowField(lumA, lumB);

                // 时间上也平滑一点，避免相邻段突变
                if (!smoothFlowField || smoothFlowField.length !== flowField.length) {
                    smoothFlowField = new Float32Array(flowField);
                } else {
                    for (let i = 0; i < flowField.length; i++) {
                        smoothFlowField[i] = smoothFlowField[i] * 0.4 + flowField[i] * 0.6;
                    }
                }

                segStartPerf = performance.now();
            }

            lastMediaTime = mediaTime;
        }

        function renderLoop(now) {
            if (!lastRenderNow) lastRenderNow = now;

            const dt = now - lastRenderNow;
            const rate = graphics.sky === 3 ? 30 : 12;
            if (dt >= 1000 / rate && skyVisible() && graphics.sky > 0) {
                lastRenderNow = now;
                if (!video.requestVideoFrameCallback && video.readyState >= 2) {
                    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                    skyPainted = true;
                } else if (graphics.sky >= 2 && ready) {
                    const frame = buildInterpolatedFrame(now);
                    drawFrame(frame);
                }
            }

            requestAnimationFrame(renderLoop);
        }

        syncSkyPlayback = () => {
            if (!skyVisible() || graphics.sky === 0) {
                if (!video.paused) video.pause();
                ready = false;
                lastMediaTime = -1;
                if (graphics.sky === 0 && skyPainted) {
                    ctx.clearRect(0, 0, canvas.width, canvas.height);
                    skyPainted = false;
                }
            } else if (video.paused && !playPending) {
                playPending = true;
                video.play().catch(error => {
                    if (error.name !== "AbortError" && error.name !== "NotAllowedError") {
                        console.warn("Sky video could not play:", error);
                    }
                }).finally(() => {
                    playPending = false;
                    if ((!skyVisible() || graphics.sky === 0) && !video.paused) video.pause();
                });
            }
        };

        video.playbackRate = VIDEO_RATE;
        video.requestVideoFrameCallback?.(onVideoFrame);
        document.addEventListener("visibilitychange", syncSkyPlayback);
        requestAnimationFrame(renderLoop);
    }

    let selectBuildingAt;
    /* == Camera Controller == */
    (() => {
        // -------- State --------
        window.pitch = -1.15;
        window.zoom = simulation?.zoom ?? 1400;
        let panX = 0, panY = 0;

        // 鼠标在 canvas 上的像素位置（用于“按鼠标位置缩放”）
        let lastMousePx = canvas.width * 0.5;
        let lastMousePy = canvas.height * 0.5;

        // -------- Limits --------
        const MIN_ZOOM = 10;
        const MAX_ZOOM = region ? 115000 : 19300;
        let zoomLimit = MAX_ZOOM, lastAspect;
        const VIEW_CHANGE_ZOOM = 150; // 从这里开始视角变化，同时停止跟随鼠标缩放

        const MIN_PITCH = -1.15; // 远处俯视
        const MAX_PITCH = 0.06;  // 如果你要 10°，改成 Math.PI / 18

        const PAN_SENS = 1.0;
        const WHEEL_ZOOM_K = 0.0005;
        const BUTTON_ZOOM_STEP = 450;
        const BUTTON_ZOOM_DURATION_MS = 240;
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
        let buttonZoom = null;

        const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
        const lerp = (a, b, t) => a + (b - a) * t;

        function easeInOut(t) {
            return t * t * (3 - 2 * t);
        }

        function pitchFromZoom(zoomValue) {
            if (zoomValue > VIEW_CHANGE_ZOOM) return MIN_PITCH;

            const t = 1 - (zoomValue - MIN_ZOOM) / (VIEW_CHANGE_ZOOM - MIN_ZOOM);
            const k = easeInOut(clamp(t, 0, 1));

            return lerp(MIN_PITCH, MAX_PITCH, k);
        }

        function fovFromPitch(pitchValue) {
            const BASE_FOV = 30 * Math.PI / 180;
            const STREET_FOV = 26 * Math.PI / 180;

            if (pitchValue < 0) return BASE_FOV;

            const t = clamp(pitchValue / MAX_PITCH, 0, 1);
            const k = easeInOut(t);

            return lerp(BASE_FOV, STREET_FOV, k);
        }

        function panScale() {
            const t = clamp((zoom - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM), 0, 1);
            return lerp(0.15, 12.0, t);
        }

        function solveCameraState(zoomValue, panXValue, panYValue) {
            const pitchValue = pitchFromZoom(zoomValue);
            const fovValue = fovFromPitch(pitchValue);

            const up = [0, 0, 1];
            const anchor = [panXValue, panYValue, 0];
            const lookAhead = 60.0;

            let eye, target;

            if (pitchValue < 0) {
                const eyeHeight = Math.max(2.0, Math.sin(-pitchValue) * zoomValue);
                const eyeBack = Math.max(0.0, Math.cos(-pitchValue) * zoomValue);

                eye = [
                    anchor[0],
                    anchor[1] - eyeBack,
                    anchor[2] + eyeHeight
                ];

                target = [
                    anchor[0],
                    anchor[1] + lookAhead,
                    anchor[2] + lookAhead * Math.tan(pitchValue * 0.35)
                ];
            } else {
                const tHead = clamp(pitchValue / MAX_PITCH, 0, 1);
                const kHead = easeInOut(tHead);

                const FIXED_EYE_HEIGHT = 2.0;
                const eyeBackHead = lerp(20.0, 75.0, kHead);

                eye = [
                    anchor[0],
                    anchor[1] - eyeBackHead,
                    anchor[2] + FIXED_EYE_HEIGHT
                ];

                target = [
                    eye[0],
                    eye[1] + lookAhead,
                    eye[2] + lookAhead * Math.tan(pitchValue)
                ];
            }

            return { pitchValue, fovValue, eye, target, up };
        }

        function unprojectPoint(px, py, ndcZ, invVP) {
            const x = (px / canvas.width) * 2 - 1;
            const y = 1 - (py / canvas.height) * 2;

            const v = [x, y, ndcZ, 1];

            const out = [
                invVP[0] * v[0] + invVP[4] * v[1] + invVP[8] * v[2] + invVP[12] * v[3],
                invVP[1] * v[0] + invVP[5] * v[1] + invVP[9] * v[2] + invVP[13] * v[3],
                invVP[2] * v[0] + invVP[6] * v[1] + invVP[10] * v[2] + invVP[14] * v[3],
                invVP[3] * v[0] + invVP[7] * v[1] + invVP[11] * v[2] + invVP[15] * v[3],
            ];

            const w = out[3];
            if (Math.abs(w) < 1e-8) return null;

            return [out[0] / w, out[1] / w, out[2] / w];
        }

        function screenToGround(px, py, zoomValue, panXValue, panYValue) {
            const { fovValue, eye, target, up } = solveCameraState(zoomValue, panXValue, panYValue);

            const proj = mat4.create();
            mat4.perspectiveZO(proj, fovValue, canvas.width / canvas.height, near, far);

            const view = mat4.create();
            mat4.lookAt(view, eye, target, up);

            const vp = mat4.create();
            mat4.multiply(vp, proj, view);

            const invVP = mat4.create();
            if (!mat4.invert(invVP, vp)) return null;

            const pNear = unprojectPoint(px, py, 0, invVP);
            const pFar = unprojectPoint(px, py, 1, invVP);
            if (!pNear || !pFar) return null;

            const dir = [
                pFar[0] - pNear[0],
                pFar[1] - pNear[1],
                pFar[2] - pNear[2]
            ];

            if (Math.abs(dir[2]) < 1e-6) return null;

            const t = -pNear[2] / dir[2];
            if (!Number.isFinite(t)) return null;

            return [
                pNear[0] + dir[0] * t,
                pNear[1] + dir[1] * t,
                0
            ];
        }

        function getZoomTarget(distance, delta) {
            return clamp(distance / Math.exp(delta * WHEEL_ZOOM_K), MIN_ZOOM, zoomLimit);
        }

        function applyZoom(newZoom, px, py) {
            const oldZoom = zoom;
            if (oldZoom === newZoom) return;

            // 只有“纯俯视阶段”才按鼠标位置缩放
            // 一旦开始视角变化（zoom <= 150），就原地变焦
            if (oldZoom > VIEW_CHANGE_ZOOM && newZoom > VIEW_CHANGE_ZOOM) {
                const before = screenToGround(px, py, oldZoom, panX, panY);
                const after = screenToGround(px, py, newZoom, panX, panY);

                if (before && after) {
                    panX += before[0] - after[0];
                    panY += before[1] - after[1];
                }
            }
            zoom = newZoom;
        }

        function cancelButtonZoom() {
            if (!buttonZoom) return;
            buttonZoom = null;
            window.updateDashboardFromZoom?.(zoom);
        }

        function advanceButtonZoom(now) {
            if (!buttonZoom) return;
            const { from, to, startedAt } = buttonZoom;
            const progress = reducedMotion.matches
                ? 1
                : clamp((now - startedAt) / BUTTON_ZOOM_DURATION_MS, 0, 1);
            const eased = 1 - (1 - progress) ** 3;
            const distance = progress === 1 ? to : from * (to / from) ** eased;
            applyZoom(distance, canvas.width / 2, canvas.height / 2);
            if (progress === 1) cancelButtonZoom();
        }

        // ===== Orbit / cinematic mode =====
        const ORBIT_PITCH = -0.7;           // 斜向下俯视，可改：-0.6 ~ -0.9
        const ORBIT_FOV = 24 * Math.PI / 180;
        const ORBIT_HEIGHT_FACTOR = 2.16;    // 基于当前 zoom 估算 orbit 半径
        const ORBIT_RADIUS_FACTOR = 2.7;
        const ORBIT_ROT_SPEED = 0.03;        // rad/s
        const ORBIT_TRANSITION_MS = 2000;

        let orbitMode = false;
        let orbitRequested = false;
        let orbitSavedState = null;

        let orbitCenter = [0, 0, 0];
        let orbitAngle = 0;
        let orbitRadius = 1000;
        let orbitHeight = 700;

        let orbitTransition = null;
        // 结构：
        // {
        //   active: true,
        //   startTime,
        //   duration,
        //   from: { eye, target, fov, pitch },
        //   to:   { eye, target, fov, pitch },
        //   onDone: fn | null
        // }

        function smooth01(t) {
            t = clamp(t, 0, 1);
            return t * t * (3 - 2 * t);
        }

        function lerp3(a, b, t) {
            return [
                lerp(a[0], b[0], t),
                lerp(a[1], b[1], t),
                lerp(a[2], b[2], t),
            ];
        }

        const skyEl = document.querySelector('#sky');
        const blockerEl = document.querySelector('#blocker');
        const groundEl = document.querySelector('#ground');
        function updateBackdrop(view, projection) {
            // Project the horizontal vanishing line using the actual camera tilt.
            const horizon = clamp(.5 - view[10] * projection[5] / (2 * Math.max(.001, view[9])), 0, 1);
            skyEl.style.display = blockerEl.style.display = horizon > 0 ? 'block' : 'none';
            skyEl.style.height = blockerEl.style.height = (100 * horizon) + '%';
            groundEl.style.setProperty('--horizon', (100 * horizon) + '%');
            syncSkyPlayback?.();
        }

        function getNormalCameraState(zoomValue, panXValue, panYValue) {
            const { eye, target, up, fovValue, pitchValue } = solveCameraState(zoomValue, panXValue, panYValue);
            return { eye, target, up, fov: fovValue, pitch: pitchValue };
        }

        function getOrbitState(angleValue) {
            const eye = [
                orbitCenter[0] + Math.cos(angleValue) * orbitRadius,
                orbitCenter[1] + Math.sin(angleValue) * orbitRadius,
                orbitCenter[2] + orbitHeight
            ];

            return {
                eye,
                target: [...orbitCenter],
                up: [0, 0, 1],
                fov: ORBIT_FOV,
                pitch: ORBIT_PITCH
            };
        }

        function startCameraTransition(fromState, toState, onDone = null, duration = ORBIT_TRANSITION_MS) {
            orbitTransition = {
                active: true,
                startTime: performance.now(),
                duration,
                from: fromState,
                to: toState,
                onDone
            };
        }

        function sampleCameraState(now) {
            // orbit 模式本体
            let baseState;
            if (orbitMode) {
                baseState = getOrbitState(orbitAngle);
            } else {
                baseState = getNormalCameraState(zoom, panX, panY);
            }

            // 如果没有过渡，直接返回
            if (!orbitTransition || !orbitTransition.active) {
                return baseState;
            }

            const tRaw = (now - orbitTransition.startTime) / orbitTransition.duration;
            const t = smooth01(tRaw);

            const mixed = {
                eye: lerp3(orbitTransition.from.eye, orbitTransition.to.eye, t),
                target: lerp3(orbitTransition.from.target, orbitTransition.to.target, t),
                up: [0, 0, 1],
                fov: lerp(orbitTransition.from.fov, orbitTransition.to.fov, t),
                pitch: lerp(orbitTransition.from.pitch, orbitTransition.to.pitch, t),
            };

            if (tRaw >= 1) {
                const done = orbitTransition.onDone;
                orbitTransition = null;
                if (done) done();
            }

            return mixed;
        }
        const map = document.querySelector(`#map`)

        function enterOrbitMode() {
            cancelButtonZoom();
            const fromState = sampleCameraState(performance.now());
            map.classList.add("layout_2");
            orbitSavedState = { zoom, panX, panY };

            orbitCenter = screenToGround(canvas.width / 2, canvas.height / 2, zoom, panX, panY)
                ?? [panX, panY, 0];
            orbitAngle = Math.atan2(fromState.eye[1] - orbitCenter[1], fromState.eye[0] - orbitCenter[0]);
            const orbitZoom = Math.max(zoom, 200);
            orbitRadius = orbitZoom * ORBIT_RADIUS_FACTOR;
            orbitHeight = orbitZoom * ORBIT_HEIGHT_FACTOR;
            startCameraTransition(fromState, getOrbitState(orbitAngle), () => {
                orbitMode = true;
            });
        }

        function exitOrbitMode() {
            map.classList.remove("layout_2");
            if (!orbitSavedState) return;
            const restore = orbitSavedState;
            const fromState = sampleCameraState(performance.now());
            zoom = restore.zoom;
            panX = restore.panX;
            panY = restore.panY;
            const toState = getNormalCameraState(zoom, panX, panY);
            orbitMode = false;
            startCameraTransition(fromState, toState, () => {
                orbitSavedState = null;
            });
        }

        window.setOrbitMode = (enabled) => {
            const requested = Boolean(enabled);
            if (orbitRequested === requested) return;
            orbitRequested = requested;
            if (requested) enterOrbitMode();
            else exitOrbitMode();
        };
        window.toggleOrbitMode = () => window.setOrbitMode(!orbitRequested);

        canvas.addEventListener("contextmenu", (event) => event.preventDefault());

        let gestureMoved = false;
        const pointers = new Map();

        function setZoomOrigin(clientX, clientY) {
            const rect = canvas.getBoundingClientRect();
            lastMousePx = (clientX - rect.left) * canvas.width / rect.width;
            lastMousePy = (clientY - rect.top) * canvas.height / rect.height;
        }

        function panBy(dx, dy) {
            const scale = panScale() * PAN_SENS;
            panX -= dx * scale;
            panY += dy * scale;
        }

        function changeZoom(delta) {
            buttonZoom = null;
            applyZoom(getZoomTarget(zoom, delta), lastMousePx, lastMousePy);
            window.updateDashboardFromZoom?.(zoom);
        }

        canvas.addEventListener("pointerdown", (event) => {
            if (event.button !== 0 && event.button !== 1) return;
            cancelButtonZoom();
            const point = {
                x: event.clientX,
                y: event.clientY,
                startX: event.clientX,
                startY: event.clientY,
                button: event.button,
                type: event.pointerType,
            };
            gestureMoved = pointers.size > 0;
            pointers.set(event.pointerId, point);
            canvas.setPointerCapture(event.pointerId);
        });

        canvas.addEventListener("pointermove", (event) => {
            const point = pointers.get(event.pointerId);
            if (!point) return;

            const dx = event.clientX - point.x;
            const dy = event.clientY - point.y;
            if (Math.hypot(event.clientX - point.startX, event.clientY - point.startY) > 4) gestureMoved = true;

            const other = point.type === "touch"
                ? [...pointers.values()].find((candidate) => candidate !== point && candidate.type === "touch")
                : null;
            const oldDistance = other && Math.hypot(point.x - other.x, point.y - other.y);
            point.x = event.clientX;
            point.y = event.clientY;
            if (orbitRequested || orbitTransition || !gestureMoved) return;

            if (other) {
                const distance = Math.hypot(point.x - other.x, point.y - other.y);
                panBy(dx / 2, dy / 2);
                if (oldDistance > 0 && distance > 0) {
                    setZoomOrigin((point.x + other.x) / 2, (point.y + other.y) / 2);
                    changeZoom(Math.log(distance / oldDistance) / WHEEL_ZOOM_K);
                }
                return;
            }
            cancelButtonZoom();
            panBy(dx, dy);
        });

        canvas.addEventListener("pointerup", (event) => {
            const point = pointers.get(event.pointerId);
            pointers.delete(event.pointerId);
            if (point?.button === 0 && !gestureMoved &&
                Math.hypot(event.clientX - point.startX, event.clientY - point.startY) <= 4) {
                selectBuildingAt?.(event.clientX, event.clientY);
            }
        });
        canvas.addEventListener("pointercancel", (event) => pointers.delete(event.pointerId));
        canvas.addEventListener("lostpointercapture", (event) => pointers.delete(event.pointerId));

        canvas.addEventListener("wheel", (event) => {
            event.preventDefault();
            if (orbitRequested || orbitTransition) return;
            setZoomOrigin(event.clientX, event.clientY);
            const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
            changeZoom(event.deltaY * scale);
        }, { passive: false });

        function zoomFromCenter(direction) {
            if (orbitRequested || orbitTransition) return;
            const base = buttonZoom?.direction === direction ? buttonZoom.to : zoom;
            const to = getZoomTarget(base, direction * BUTTON_ZOOM_STEP);
            if (reducedMotion.matches) {
                buttonZoom = null;
                applyZoom(to, canvas.width / 2, canvas.height / 2);
                window.updateDashboardFromZoom?.(zoom);
                return;
            }
            if (to === buttonZoom?.to) return;
            if (to === zoom) {
                cancelButtonZoom();
                return;
            }
            buttonZoom = { from: zoom, to, direction, startedAt: performance.now() };
        }

        document.getElementById("zoomIn")?.addEventListener("click", () => zoomFromCenter(1));
        document.getElementById("zoomOut")?.addEventListener("click", () => zoomFromCenter(-1));
        document.getElementById("resetBtn")?.addEventListener("click", () => {
            buttonZoom = null;
            orbitMode = false;
            orbitTransition = null;
            orbitSavedState = null;
            pitch = MIN_PITCH;
            zoom = simulation?.zoom ?? 1400;
            panX = 0;
            panY = 0;
            lastMousePx = canvas.width / 2;
            lastMousePy = canvas.height / 2;
            window.updateDashboardFromZoom?.(zoom);
            if (orbitRequested) enterOrbitMode();
        });
        window.setOrbitMode(document.getElementById("chat")?.classList.contains("open"));

        // -------- Apply to GPU --------
        let previousCamera;
        window.camera = (mat4, GPUResources, device, matrix) => {
            const now = performance.now();
            advanceButtonZoom(now);

            // orbit 模式下自动旋转
            if (orbitMode && !orbitTransition) {
                orbitAngle += deltaTime * ORBIT_ROT_SPEED;
            }

            const currentAspect = canvas.width / canvas.height;
            if (overview && !orbitRequested) {
                if (currentAspect !== lastAspect) {
                    lastAspect = currentAspect;
                    zoomLimit = overviewZoomLimit(currentAspect, MAX_ZOOM);
                }
                if (zoom > zoomLimit) {
                    zoom = zoomLimit;
                    window.updateDashboardFromZoom?.(zoom);
                }
                [panX, panY] = overviewPan(zoom, currentAspect, panX, panY);
            }
            const cam = sampleCameraState(now);

            pitch = cam.pitch;

            const cameraState = [cam.fov, canvas.width, canvas.height, ...cam.eye, ...cam.target, ...cam.up];
            if (previousCamera && cameraState.every((value, index) => value === previousCamera[index])) return false;
            previousCamera = cameraState;
            cameraEye = cam.eye;
            if (overview) {
                desiredExtent = orbitRequested
                    ? orbitExtent(orbitCenter, orbitRadius, orbitHeight, ORBIT_FOV, currentAspect, requestedExtent)
                    : overviewExtent(zoom, currentAspect, panX, panY, requestedExtent);
                scheduleExpansion();
            }
            if (simulation) near = Math.max(.5, cam.eye[2] * .005);
            mat4.perspectiveZO(matrix.projection, cam.fov, currentAspect, near, far);
            device.queue.writeBuffer(GPUResources.buffer.camera, 0, matrix.projection);

            matrix.view = mat4.create();
            mat4.lookAt(matrix.view, cam.eye, cam.target, cam.up);
            updateBackdrop(matrix.view, matrix.projection);
            device.queue.writeBuffer(GPUResources.buffer.camera, 64, matrix.view);

            matrix.world = mat4.create();
            mat4.multiply(matrix.world, matrix.world, matrix.transform);
            device.queue.writeBuffer(GPUResources.buffer.transform, 0, matrix.world);
            return true;
        };
    })();

    /* == Interaction == */
    const interactionU32 = new Uint32Array(4);
    const buildingCard = document.getElementById("buildingCard");
    const buildingLabel = document.getElementById("buildingLabel");
    const buildingDetails = document.getElementById("buildingDetails");
    let hoverPoint = null;
    let hoverDirty = false;
    let lastHoverAt = -Infinity;
    let selectionVersion = 0;
    let pendingSelection = null;
    let pickBusy = false;
    let needsRender = false;

    function writeInteraction(index, id) {
        if (interactionU32[index] === id) return;
        interactionU32[index] = id;
        device.queue.writeBuffer(GPUResources.buffer.interaction, 0, interactionU32);
        needsRender = true;
    }

    function pointOnMap(clientX, clientY) {
        const rect = canvas.getBoundingClientRect();
        const x = (clientX - rect.left) / rect.width;
        const y = (clientY - rect.top) / rect.height;
        return x >= 0 && x < 1 && y >= 0 && y < 1 ? { x, y } : null;
    }

    function setHover(point) {
        if (!point && !hoverPoint) return;
        if (point && hoverPoint?.x === point.x && hoverPoint.y === point.y) return;
        hoverPoint = point;
        hoverDirty = Boolean(point);
        if (!point) writeInteraction(0, 0);
    }

    function setSelection(id) {
        const building = region?.selection(id) ?? buildingContextByGpuId.get(id) ?? null;
        writeInteraction(1, building ? id : 0);
        window.selectedBuilding = building;

        if (buildingCard) buildingCard.hidden = !building;
        if (buildingLabel) {
            buildingLabel.textContent = building?.osmId ? `Building · OSM ${building.osmId}` : "Selected building";
        }
        if (buildingDetails) {
            const details = [];
            if (building?.propertyType && building.propertyType !== "yes") {
                details.push(String(building.propertyType).replaceAll("_", " "));
            }
            if (Number.isFinite(building?.heightMeters)) {
                details.push(`${Math.round(building.heightMeters)} m rendered height`);
            }
            if (!details.length && Number.isFinite(building?.latitude) && Number.isFinite(building?.longitude)) {
                details.push(`${building.latitude.toFixed(5)}, ${building.longitude.toFixed(5)}`);
            }
            buildingDetails.textContent = details.join(" · ");
        }
        window.dispatchEvent(new CustomEvent("building-selection", { detail: building }));
    }

    selectBuildingAt = (clientX, clientY) => {
        const point = pointOnMap(clientX, clientY);
        if (point && ready.buildings && !gpuFailed) {
            pendingSelection = { point, version: ++selectionVersion };
        }
    };

    canvas.addEventListener("pointermove", (event) => {
        const point = event.pointerType !== "touch" && event.buttons === 0
            ? pointOnMap(event.clientX, event.clientY)
            : null;
        setHover(point);
    });
    canvas.addEventListener("pointerleave", () => setHover(null));
    document.getElementById("clearBuilding")?.addEventListener("click", () => {
        selectionVersion++;
        pendingSelection = null;
        setSelection(0);
    });

    async function pickBuilding(point) {
        const px = Math.floor(point.x * canvas.width);
        const py = Math.floor(point.y * canvas.height);
        const encoder = device.createCommandEncoder();
        const renderPass = encoder.beginRenderPass({
            colorAttachments: [{
                view: texture.hover.createView(),
                loadOp: "clear",
                clearValue: { r: 0, g: 0, b: 0, a: 0 },
                storeOp: "store",
            }],
            depthStencilAttachment: {
                view: texture.depth.createView(),
                depthReadOnly: true,
            },
        });

        renderPass.setPipeline(GPUResources.renderPipeline.interaction);
        renderPass.setBindGroup(0, GPUResources.bindGroup.global);
        renderPass.setScissorRect(px, py, 1, 1);
        drawBuildings(renderPass);
        if (!simulation) facades.draw(renderPass, true);
        renderPass.end();

        const readback = GPUResources.buffer.hover;
        encoder.copyTextureToBuffer(
            { texture: texture.hover, origin: { x: px, y: py } },
            { buffer: readback, bytesPerRow: 256 },
            { width: 1, height: 1, depthOrArrayLayers: 1 }
        );
        device.queue.submit([encoder.finish()]);
        await readback.mapAsync(GPUMapMode.READ);
        try {
            return new Uint32Array(readback.getMappedRange(0, 4))[0];
        } finally {
            readback.unmap();
        }
    }

    function updatePicking(now, sceneChanged, cameraChanged) {
        if (sceneChanged && hoverPoint) hoverDirty = true;
        if (!ready.buildings || pickBusy) return;
        const selection = pendingSelection;
        const hoverInterval = graphics.facades < 2 ? 160 : 100;
        if (!selection && (cameraChanged || !hoverDirty || now - lastHoverAt < hoverInterval)) return;

        const point = selection?.point ?? hoverPoint;
        if (selection) {
            pendingSelection = null;
        } else {
            hoverDirty = false;
            lastHoverAt = now;
        }

        pickBusy = true;
        pickBuilding(point).then((id) => {
            if (gpuFailed) return;
            if (selection && selection.version === selectionVersion) setSelection(id);
            if (!selection && point === hoverPoint) writeInteraction(0, id);
        }).catch(handleGpuFailure).finally(() => {
            pickBusy = false;
        });
    }

    // Use the existing model depth and one color attachment at street level.
    // The shader's height fade reaches zero at this same cutoff.
    const STREET_BLUR_HEIGHT = 62;
    function getBlurTarget() {
        if (!graphics.blur || cameraEye[2] >= STREET_BLUR_HEIGHT) {
            if (blurTarget) releaseBlurTarget();
            return null;
        }
        if (!blurTarget) {
            const color = device.createTexture({
                label: "Street scene color",
                size: [canvas.width, canvas.height],
                format: format_canvas,
                usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
            });
            const colorView = color.createView();
            const depthView = texture.depth.createView();
            const bindGroup = device.createBindGroup({
                layout: compositePipeline.getBindGroupLayout(0),
                entries: [
                    { binding: 0, resource: colorView },
                    { binding: 1, resource: depthView },
                    { binding: 2, resource: { buffer: GPUResources.buffer.camera } },
                    { binding: 3, resource: compositeSampler },
                ],
            });
            blurTarget = { color, colorView, depthView, bindGroup };
        }
        return blurTarget;
    }

    function drawBuildings(pass) {
        if (region) return region.draw(pass);
        if (compact) return cityGeometry.draw(pass);
        pass.setVertexBuffer(0, GPUResources.buffer.vertex);
        pass.setVertexBuffer(1, GPUResources.buffer.vertexId);
        pass.setIndexBuffer(GPUResources.buffer.indices, "uint32");
        buildingDrawRanges.draw(pass);
    }

    /* == Render Loop == */
    const render = (now, streamDone) => {
        if (!ready.GPU || !ready.buildings) return
        let encoder, renderPass
        encoder = device.createCommandEncoder()
        const target = getBlurTarget();
        const displayView = context.getCurrentTexture().createView();
        const profile = timings?.begin(encoder, "buildings");
        shadows.prepare(encoder, cameraEye, matrix.view, now, streamDone);

        renderPass = encoder.beginRenderPass({
            timestampWrites: profile?.stamp("scene"),
            colorAttachments: [
                {
                    view: target?.colorView ?? displayView,
                    loadOp: "clear",
                    clearValue: { r: 0, g: 0, b: 0, a: 0 },
                    storeOp: "store",
                }
            ],
            depthStencilAttachment: {
                view: target?.depthView ?? texture.depth.createView(),
                depthLoadOp: `clear`,
                depthClearValue: 1.0,
                depthStoreOp: `store`,
            }
        });

        if (gpuScene) gpuScene.drawLines(renderPass, GPUResources.bindGroup.global);
        renderPass.setPipeline(GPUResources.renderPipeline.model)
        renderPass.setBindGroup(0, GPUResources.bindGroup.global)
        renderPass.setBindGroup(1, shadows.bindGroup);
        renderPass.setBindGroup(2, surfaces.walls.bindGroup);

        if (GPUResources.data.rendering.indexByteOffset > 0) {
            drawBuildings(renderPass);
        }

        if (!simulation) facades.draw(renderPass);
        shadows.drawGround(renderPass);
        pavement.draw(renderPass);
        renderPass.end()

        if (target) {
            const composite = encoder.beginRenderPass({
                colorAttachments: [{
                    view: displayView,
                    loadOp: "clear",
                    clearValue: { r: 0, g: 0, b: 0, a: 0 },
                    storeOp: "store",
                }],
            });
            composite.setPipeline(compositePipeline);
            composite.setBindGroup(0, target.bindGroup);
            composite.draw(3);
            composite.end();
        }
        profile?.resolve();
        device.queue.submit([encoder.finish()]);
        profile?.read();
    }

    /* == FPS statistics == */
    let activeFrames = 0;
    let activeDuration = 0;
    let cadenceFrames = 0;
    let cadenceDuration = 0;
    let lastNavigationTime = null;
    let lastStatsAt = performance.now();
    const performanceContext = document.getElementById("mapPerformanceContext");
    function updatePerformance(now, active, consecutive) {
        if (!log.fps) return;
        if (!document.hidden && frameDuration > 0 && frameDuration < 1500) {
            if (lastNavigationTime === null) {
                cadenceFrames++;
                cadenceDuration += frameDuration;
            }
            if (active && consecutive) {
                activeFrames++;
                activeDuration += frameDuration;
            }
        }
        if (now - lastStatsAt < 750) return;
        const vertexMB = (GPUResources.data.rendering.vertexByteOffset / 1048576).toFixed(1)
        const indexMB = (GPUResources.data.rendering.indexByteOffset / 1048576).toFixed(1)
        const measuredNavigation = activeFrames > 0;
        if (measuredNavigation) lastNavigationTime = activeDuration / activeFrames;
        const displayedTime = lastNavigationTime ?? (cadenceFrames ? cadenceDuration / cadenceFrames : null);
        if (displayedTime !== null) {
            log.fps.textContent = Math.round(1000 / displayedTime);
            log.time.textContent = displayedTime.toFixed(1) + " ms";
            performanceContext.textContent = lastNavigationTime === null ? "Browser cadence"
                : active && measuredNavigation ? "Live · moving the map" : "Last map movement";
            performanceContext.hidden = false;
        }
        activeFrames = 0;
        activeDuration = 0;
        cadenceFrames = 0;
        cadenceDuration = 0;
        lastStatsAt = now;
        log.received.textContent = stats.received.toLocaleString("en-US");
        log.pending.textContent = (GPUResources.data.pending.length - GPUResources.data.pendingHead).toLocaleString("en-US");
        log.processed.textContent = stats.processed.toLocaleString("en-US");
        log.vertex.textContent = vertexMB + " MB";
        log.index.textContent = indexMB + " MB";
    }


    let lastTime = performance.now();
    let deltaTime = 0;
    let frameDuration = 0;
    let drawnCount = 0;
    let lastOverviewDraw = -Infinity;
    let drawPercent = -1;
    let wasActive = false;
    let wasSampling = false;
    let lastActivityAt = -Infinity;
    reportGraphicsLevel();

    function frame(now) {
        if (gpuFailed) return;
        frameDuration = Math.max(0, now - lastTime);
        deltaTime = Math.min(0.1, frameDuration / 1000);
        lastTime = now;
        try {
            const started = performance.now();
            const cameraChanged = window.camera(mat4, GPUResources, device, matrix);
            const streamDone = streamCompleted && stats.processed >= stats.received;
            // Keep interaction at full cadence. Coalesce background redraws of
            // large, stationary scenes while the next pages are arriving.
            const deferUploadDraw = compact && !streamDone && !needsRender && !graphicsChanged &&
                drawnCount > 50000 && now - lastOverviewDraw < 120;
            const sceneChanged = cameraChanged || (stats.processed !== drawnCount && !deferUploadDraw);
            if (sceneChanged) {
                mat4.multiply(viewProjection, matrix.projection, matrix.view);
                (cityGeometry ?? buildingDrawRanges).update(viewProjection);
            }
            if (sceneChanged || graphicsChanged) {
                if (!simulation) facades.update(cameraEye, matrix.view, matrix.projection, graphics.facades);
                pavement.update(cameraEye);
                surfaces.ground.update(cameraEye, viewProjection, canvas.clientWidth, canvas.clientHeight, graphics.surfaces);
            }
            if (cameraChanged || graphicsChanged) {
                surfaces.walls.update(cameraEye, graphics.surfaces);
            }
            if (graphicsChanged) {
                shadows.setQuality(graphics.shadows);
                reportGraphicsLevel();
                needsRender = true;
                graphicsChanged = false;
            }
            const redraw = ready.buildings && (sceneChanged || needsRender || (!deferUploadDraw && shadows.needsRefresh(now, streamDone))
                || (trace && streamDone && !completeFramePending));
            if (redraw) {
                render(now, streamDone);
                drawnCount = stats.processed;
                lastOverviewDraw = now;
                if (trace && !completeFramePending) {
                    const count = drawnCount;
                    const first = !firstFramePending;
                    firstFramePending = true;
                    completeFramePending = streamDone;
                    const memory = { ...writer.stats, vertexBytes: GPUResources.data.rendering.vertexByteOffset,
                        indexBytes: GPUResources.data.rendering.indexByteOffset,
                        idBytes: GPUResources.data.rendering.vertexIdByteOffset };
                    trace.log.submittedFrames ??= [];
                    trace.log.submittedFrames.push({ at: trace.elapsed(), count });
                    const milestone = count >= 512 && !trace.log.prefixSubmitted;
                    if (milestone) trace.log.prefixSubmitted = count;
                    if (first || streamDone || milestone) {
                        const final = streamDone;
                        if (final) {
                            trace.log.drawnIndices = buildingDrawRanges.visibleIndexCount;
                            trace.log.totalIndices = buildingDrawRanges.total;
                            trace.log.quality = log.quality.textContent;
                            trace.log.submittedIds = trace.log.uploadedIds.filter((id, i) =>
                                buildingDrawRanges.includes(trace.log.offsets[i], trace.log.offsets[i + 1] ?? buildingDrawRanges.total));
                            delete trace.log.offsets;
                            trace.log.camera = Array.from(viewProjection);
                            if (params.get("compare") === "three") {
                                window.compareGeometry = async () => {
                                    const { compareRenderers } = await import("../tools/compare-renderers.js");
                                    return compareRenderers({
                                        device, resources: GPUResources, ranges: buildingDrawRanges, canvas,
                                        matrix: { shader: interactionShader, viewProjection },
                                        contexts: buildingContextByGpuId,
                                    });
                                };
                            }
                            trace.log.screen = [canvas.width, canvas.height];
                            trace.log.adapter = adapter.info?.description;
                        }
                        device.queue.onSubmittedWorkDone().then(() => {
                            if (milestone) trace.log.prefixFrameMs = trace.elapsed();
                            trace.frame(count, final, timings?.latest, memory);
                        }, handleGpuFailure);
                    } else if (timings?.latest && trace.log.gpu.at(-1) !== timings.latest) {
                        trace.log.gpu.push(timings.latest);
                    }
                }
                needsRender = false;
            }
            const active = redraw && cameraChanged && !document.hidden && streamDone;
            if (active) lastActivityAt = now;
            const auto = settings.preferences.mode === "auto";
            const sampling = auto && streamDone && !document.hidden && now - lastActivityAt < 100;
            let changeTier = false;
            if (sampling) {
                if (active) probeGPU(now);
                const gpuMs = measuredGPU && performance.now() - measuredGPU.at < 380 ? measuredGPU.ms : 0;
                const renderMs = Math.min(190, Math.max(performance.now() - started, gpuMs));
                const next = adaptiveQuality.sample(now, frameDuration, renderMs);
                changeTier = next !== graphics.resolution;
            } else if (wasSampling) {
                adaptiveQuality.pause(now);
                clearGPUMeasurement();
            }
            wasSampling = sampling;
            updatePerformance(now, active, wasActive);
            wasActive = active;
            updatePicking(now, sceneChanged, cameraChanged);
            if (changeTier) applyGraphics();

            if (streamCompleted && !mapReady && !streamFailed) {
                if (drawnCount === stats.received) {
                    mapReady = true;
                    writer.release();
                    if (ready.buildings) {
                        reportStatus("ready", "Map ready.");
                        simulation?.loaded(bbox);
                        scheduleExpansion();
                    }
                    else failStream("No building data was available. Try loading the map again.");
                } else {
                    const percent = Math.floor(100 * drawnCount / stats.received);
                    if (percent !== drawPercent) {
                        drawPercent = percent;
                        reportStatus("loading", "Drawing buildings…", percent / 100);
                    }
                }
            }
        } catch (error) {
            handleGpuFailure(error);
            return;
        }
        requestAnimationFrame(frame);
    }

    function scheduleExpansion() {
        if (!overview || !mapReady || expansionTimer || gpuFailed || streamFailed) return;
        const growing = () => desiredExtent.some((n, axis) => n > requestedExtent[axis]);
        if (!growing()) return;
        // Collapse a burst of wheel/button input into one larger window.
        expansionTimer = setTimeout(() => {
            expansionTimer = null;
            if (!growing() || gpuFailed || streamFailed) return;
            const exclude = bbox;
            requestedExtent = desiredExtent;
            bbox = overviewBounds(city.center, requestedExtent);
            window.currentMapBbox = { ...bbox };
            mapReady = streamCompleted = false;
            streamFraction = null;
            drawPercent = -1;
            // A reverse proxy may have retired the idle WebSocket.
            if (ws.readyState !== WebSocket.OPEN) {
                const receive = ws.onmessage;
                ws = new WebSocket(wsUrl);
                ws.onmessage = receive;
                watchSocket(ws);
                monitorStream();
                ws.addEventListener("open", () => startStream(exclude), { once: true });
            } else {
                startStream(exclude);
            }
        }, 180);
    }

    function startStream(exclude) {
        if (gpuFailed || streamFailed) return;
        if (ws.readyState !== WebSocket.OPEN) {
            failStream("The building connection closed. Try loading the map again.");
            return;
        }
        reportStatus("loading", loadingMessage);
        monitorStream();
        if (region) {
            region.load(ws, fraction => {
                monitorStream();
                reportStatus("loading", loadingMessage, fraction);
            }).then(({count, vertexBytes, indexBytes}) => {
                if (gpuFailed || streamFailed) return;
                clearTimeout(streamTimer);
                streamCompleted = ready.buildings = true;
                stats.received = stats.processed = count;
                GPUResources.data.rendering.vertexByteOffset = vertexBytes;
                GPUResources.data.rendering.indexByteOffset = indexBytes;
                requestAnimationFrame(frame);
            }).catch(error => {
                failStream("Regional study unavailable. Check the building server and dataset.", error);
                ws.close();
            });
            return;
        }
        const request = {
            ...options.request,
            type: "start",
            city: selectedCity,
            dataset: params.get("dataset"),
            coverage: selectedCity !== "seattle" || study || params.has("coverage") ? options.request.coverage : undefined,
            ...(overview && { overview: true, exclude }),
            bbox,
            layer: "gis_osm_buildings_a_free_1",
        };
        if (request.trace) request.requestId = crypto.randomUUID();
        trace = startLog(options, request, "classic", canvas);
        if (trace) {
            trace.log.offsets = [];
            trace.log.writeBufferMs = 0;
        }
        ws.send(JSON.stringify(request));
        if (!exclude) requestAnimationFrame(frame);
    }

    function watchSocket(socket) {
        socket.addEventListener("error", () => {
            if (socket === ws && !streamCompleted) failStream("The building server could not be reached. Try loading the map again.");
        });
        socket.addEventListener("close", () => {
            if (socket === ws && !streamCompleted) failStream("The building connection closed. Try loading the map again.");
        });
    }
    watchSocket(ws);
    simulation?.attach(() => { needsRender = true; }, () => {
        gpuFailed = true;
        ws.close();
        device.destroy();
    });
    if (gpuFailed) return;
    if (ws.readyState === WebSocket.OPEN) {
        startStream();
    } else if (ws.readyState === WebSocket.CONNECTING) {
        reportStatus("loading", "Connecting to the building server…");
        monitorStream();
        ws.addEventListener("open", () => startStream(), { once: true });
    } else {
        failStream("The building server could not be reached. Try loading the map again.");
    }
}
