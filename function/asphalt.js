// One metre of repeating asphalt. The bake uses R = depth,
// G = cone ratio / 0.125, BA = tangent normal XY in [0, 1].
const MAX_RATIO = 0.125;
const RELIEF = 0.012;

function makeAggregate(size) {
    const mask = size - 1;
    const depth = new Uint8Array(size * size);
    const albedo = new Int8Array(depth.length);
    let seed = 0xe2b7d95;
    function random() {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return (seed >>> 0) / 4294967296;
    }

    for (let i = 0; i < depth.length; i++) {
        depth[i] = 172 + 35 * random() + (random() < .08 ? 24 : 0);
        albedo[i] = 9 * (random() - random());
    }

    // Crushed stone has angular, tilted faces and rides above a fine
    // aggregate bed. The largest chips still read after CSS resampling.
    // Wrap each splat so a cut stone continues across the bake boundary.
    const aggregateSizes = [
        { density: .024, radius: 2.2, spread: 2.5, top: 51, range: 45 },
        { density: .075, radius: 1.1, spread: 1.7, top: 83, range: 55 },
        { density: .175, radius: .58, spread: .9, top: 112, range: 57 },
    ];
    for (const { density, radius, spread, top, range } of aggregateSizes) {
        for (let k = 0; k < depth.length * density; k++) {
            const cx = random() * size, cy = random() * size;
            const r = radius + spread * random();
            const aspect = 1 + random() * .75;
            const angle = random() * 2 * Math.PI;
            const cos = Math.cos(angle), sin = Math.sin(angle);
            const height = top + range * random();
            const tone = 52 * (random() - .45);
            const tilt = (random() - .5) * 43;
            const extent = r * 1.16;
            for (let y = Math.ceil(cy - extent); y <= cy + extent; y++) {
                for (let x = Math.ceil(cx - extent); x <= cx + extent; x++) {
                    const dx = (x - cx) / r, dy = (y - cy) / r;
                    const u = cos * dx + sin * dy, v = (cos * dy - sin * dx) * aspect;
                    const d = Math.max(Math.abs(u), .5 * Math.abs(u) + .87 * Math.abs(v));
                    if (d > 1) continue;
                    const i = (y & mask) * size + (x & mask);
                    const slope = Math.max(0, d - .58) / .42;
                    const z = height + tilt * u + 95 * slope * slope + 9 * random();
                    if (z < depth[i]) {
                        depth[i] = z;
                        albedo[i] = tone;
                    }
                }
            }
        }
    }
    return { depth, albedo };
}

// Sampled relaxed cone construction (GPU Gems 3, ch. 18). Unlike an empty
// cone, a relaxed cone can include the ray's entry into a stone. Limit it by
// where that ray would emerge again. In texels per byte of depth, no point
// farther than MAX_RATIO * size can tighten a cone, even on a wrapped tile.
export function makeCones(depth, size, data) {
    const mask = size - 1;
    const radius = MAX_RATIO * size;
    const maxSlope = radius / 255;
    const offsets = [];
    for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
            const r = Math.hypot(dx, dy);
            if (r > 0 && r < radius) offsets.push({ dx, dy, r });
        }
    }
    offsets.sort((a, b) => a.r - b.r);

    for (let i = 0; i < depth.length; i++) {
        const x = i & mask, y = (i - x) / size;
        const source = depth[i];
        let ratio = maxSlope;
        for (let j = 0; j < offsets.length; j++) {
            const { dx, dy, r } = offsets[j];
            if (r >= ratio * source) break;
            const entry = depth[((y + dy) & mask) * size + ((x + dx) & mask)];
            if (r >= ratio * (source - entry)) continue;
            // Ray from (x, y, 0) through the candidate entry. Trace only
            // until it leaves the current cone, with half-texel samples.
            const slope = entry / r;
            const end = ratio * source / (1 + ratio * slope);
            let previousGap = 0;
            for (let s = r; s < end; s += 0.5) {
                const t = Math.min(s + 0.5, end);
                const u = x + dx * (t / r), v = y + dy * (t / r);
                const a = Math.floor(u), b = Math.floor(v);
                const left = a & mask, right = (a + 1) & mask;
                const row = (b & mask) * size, next = ((b + 1) & mask) * size;
                const d0 = depth[row + left] * (1 - (u - a)) + depth[row + right] * (u - a);
                const d1 = depth[next + left] * (1 - (u - a)) + depth[next + right] * (u - a);
                const gap = d0 + (d1 - d0) * (v - b) - slope * t;
                if (gap > 0) {
                    const exit = s + (t - s) * (-previousGap / (gap - previousGap));
                    ratio = Math.min(ratio, exit / (source - exit * slope));
                    break;
                }
                previousGap = gap;
            }
        }
        data[4 * i + 1] = Math.floor(255 * ratio / maxSlope);
    }
}

function bakeAsphalt(size) {
    if (!Number.isInteger(size) || size < 16 || size > 256 || (size & (size - 1))) {
        throw new RangeError("Asphalt size must be a power of two from 16 to 256");
    }
    const { depth, albedo } = makeAggregate(size);
    const data = new Uint8Array(size * size * 4);
    const mask = size - 1;
    const scale = 0.5 * RELIEF * size / 255;
    for (let i = 0; i < depth.length; i++) {
        const x = i & mask, row = i - x;
        const nx = (depth[row + ((x + 1) & mask)] - depth[row + ((x - 1) & mask)]) * scale;
        const ny = (depth[(i + size) & (depth.length - 1)] - depth[(i - size) & (depth.length - 1)]) * scale;
        const factor = 127.5 / Math.sqrt(1 + nx * nx + ny * ny);
        data[4 * i] = depth[i];
        data[4 * i + 2] = Math.round(127.5 + nx * factor);
        data[4 * i + 3] = Math.round(127.5 + ny * factor);
    }
    makeCones(depth, size, data);
    return { data, albedo };
}

export function createAsphalt(size = 128) {
    const { data } = bakeAsphalt(size);
    return { size, data };
}

function smooth(lo, hi, x) {
    const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
    return t * t * (3 - 2 * t);
}

// Bilinear sampling across the repeated tile, with integer texel centres.
function sample(data, size, x, y, channel) {
    const mask = size - 1;
    const u = Math.floor(x), v = Math.floor(y);
    const left = (u & mask) * 4 + channel, right = ((u + 1) & mask) * 4 + channel;
    const row = (v & mask) * size * 4, next = ((v + 1) & mask) * size * 4;
    const a = data[row + left] + (data[row + right] - data[row + left]) * (x - u);
    const b = data[next + left] + (data[next + right] - data[next + left]) * (x - u);
    return (a + (b - a) * (y - v)) / 255;
}

// Trace *from* the light to the texel. The map's sun is at world -X/-Y,
// so on a Y-down canvas the incoming ray travels right and up. A shallow
// angle emphasizes the millimetre-scale ridges. This runs once, off-frame.
function occlusion(data, size, x, y, depth) {
    const du = 0.70 * RELIEF / 0.24, dv = -0.55 * RELIEF / 0.24;
    const rayRatio = Math.sqrt(du * du + dv * dv);
    let lo = 0, hi = depth;
    let z = 0;
    for (let i = 0; i < 8; i++) {
        if (z >= depth - 0.025) return 0;
        const u = x + (z - depth) * du * size, v = y + (z - depth) * dv * size;
        const gap = sample(data, size, u, v, 0) - z;
        if (gap <= 0) {
            hi = z;
            break;
        }
        const cone = sample(data, size, u, v, 1) * MAX_RATIO;
        lo = z;
        z += Math.max(1 / 255, gap * cone / (rayRatio + cone));
    }
    // If the step budget ran out, the target itself is a known upper bound.
    for (let i = 0; i < 4; i++) {
        const mid = (lo + hi) * 0.5;
        const u = x + (mid - depth) * du * size, v = y + (mid - depth) * dv * size;
        if (sample(data, size, u, v, 0) > mid) lo = mid;
        else hi = mid;
    }
    return smooth(0.025, 0.18, depth - hi);
}

// CSS planes at 0, 3 and 6 mm above the binder. Keep the bottom layer
// opaque and lightly textured even where raised chips move away in parallax.
export function createAsphaltLayers(size = 128) {
    const { data, albedo } = bakeAsphalt(size);
    const layers = Array.from({ length: 3 }, () => new Uint8ClampedArray(data.length));
    for (let p = 0; p < data.length; p += 4) {
        const x = (p / 4) % size, y = Math.floor(p / 4 / size);
        const d = data[p] / 255;
        const nx = data[p + 2] / 127.5 - 1, ny = data[p + 3] / 127.5 - 1;
        const diffuse = -0.70 * nx + 0.55 * ny;
        const shade = occlusion(data, size, x, y, d);
        const cavity = smooth(.58, .85, d);
        const stone = albedo[p / 4];
        const value = 89 + stone * .75 + diffuse * 64 - shade * 29 - cavity * 12 + (0.54 - d) * 45;
        for (let i = 0; i < 3; i++) {
            const layer = layers[i];
            const tone = Math.max(12, Math.min(218, value + (i - 0.7) * 6));
            layer[p] = tone;
            layer[p + 1] = tone + 12 - stone * .04;
            layer[p + 2] = tone + 25 - stone * .12;
        }
        layers[0][p + 3] = 255;
        layers[1][p + 3] = 255 * (1 - smooth(0.48, 0.68, d));
        layers[2][p + 3] = 255 * (1 - smooth(0.32, 0.47, d));
    }
    return layers;
}
