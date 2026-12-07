// One metre of repeating asphalt. The bake uses R = depth,
// G = cone ratio / 0.125, BA = tangent normal XY in [0, 1].
const MAX_RATIO = 0.125;
const RELIEF = 0.012;

function makeDepth(size) {
    const mask = size - 1;
    const depth = new Uint8Array(size * size).fill(183);
    let seed = 0xe2b7d95;
    function random() {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return (seed >>> 0) / 4294967296;
    }

    // Rounded aggregate, chipped edges and flecks of fine grit in the binder.
    // Wrap the splats themselves so cut stones continue across tile edges.
    for (let k = 0; k < size * size * 0.26; k++) {
        const cx = random() * size, cy = random() * size;
        const radius = 0.65 + 1.95 * random() ** 2;
        const aspect = 1 + random() * 0.85;
        const skew = random() * 1.4 - 0.7;
        const top = 55 + random() * 94;
        for (let y = Math.ceil(cy - radius); y <= cy + radius; y++) {
            const v = (y - cy) * aspect / radius;
            const mid = cx + skew * (y - cy);
            for (let x = Math.ceil(mid - radius); x <= mid + radius; x++) {
                const u = (x - mid) / radius;
                const d = u * u + v * v;
                if (d > 1) continue;
                const i = (y & mask) * size + (x & mask);
                depth[i] = Math.min(depth[i], top + 24 * d + 58 * d * d);
            }
        }
    }
    for (let i = 0; i < depth.length; i++) {
        depth[i] += Math.round((random() + random() - 1) * 39);
    }
    return depth;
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

export function createAsphalt(size = 128) {
    if (!Number.isInteger(size) || size < 16 || size > 256 || (size & (size - 1))) {
        throw new RangeError("Asphalt size must be a power of two from 16 to 256");
    }
    const depth = makeDepth(size);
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
    const { data } = createAsphalt(size);
    const layers = Array.from({ length: 3 }, () => new Uint8ClampedArray(data.length));
    for (let p = 0; p < data.length; p += 4) {
        const x = (p / 4) % size, y = Math.floor(p / 4 / size);
        const d = data[p] / 255;
        const nx = data[p + 2] / 127.5 - 1, ny = data[p + 3] / 127.5 - 1;
        const light = 55 * (-0.70 * nx + 0.55 * ny) - 23 * occlusion(data, size, x, y, d);
        // Reuse the first 64 depths as an 8x8 periodic noise grid for weathering.
        const age = sample(data, 8, x * 8 / size, y * 8 / size, 0) - 0.54;
        const value = 96 + age * 22 + light + (0.54 - d) * 53;
        for (let i = 0; i < 3; i++) {
            const layer = layers[i];
            const shade = value + (i - 0.7) * 6;
            layer[p] = shade;
            layer[p + 1] = shade + 13;
            layer[p + 2] = shade + 27 - age * 9;
        }
        layers[0][p + 3] = 255;
        layers[1][p + 3] = 255 * (1 - smooth(0.48, 0.68, d));
        layers[2][p + 3] = 255 * (1 - smooth(0.32, 0.47, d));
    }
    return layers;
}
