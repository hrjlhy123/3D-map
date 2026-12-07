// Hash world positions, never the current camera or the order of chunk jobs.
function hash(x, y) {
    let h = Math.imul(x, 0x7feb352d) ^ Math.imul(y, 0x846ca68b);
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
}

// Every half metre, choose a new phase of the baked aggregate. In the overlap
// zone, dither between the four surrounding patches instead of crossfading:
// individual chips keep their contrast and the three elevations stay registered.
function patchMasks(step) {
    const masks = new Uint8Array(step * step * 16);
    for (let i = 0; i < masks.length; i++) {
        const x = i % step, y = Math.floor(i / step) % step;
        const bits = hash(i, 37);
        const east = x + .5 > step * (.25 + (bits & 255) / 510);
        const south = y + .5 > step * (.25 + ((bits >>> 8) & 255) / 510);
        masks[i] = Number(east) + 2 * Number(south);
    }
    return masks;
}

// Reduce baked tiles to the current CSS pixel density. A doubled source lets
// the inner loop read a wrapped neighbourhood without division or branches.
function filteredTile(tile, pixels) {
    const size = Math.sqrt(tile.length / 4);
    const row = 2 * pixels;
    const result = new Uint32Array(row * row);
    const scale = size / pixels;
    const taps = Math.max(1, Math.round(scale));
    for (let y = 0; y < pixels; y++) {
        const top = Math.round((y + .5) * scale - taps / 2);
        for (let x = 0; x < pixels; x++) {
            const left = Math.round((x + .5) * scale - taps / 2);
            let packed = 0;
            for (let c = 0; c < 4; c++) {
                let total = 0;
                for (let dy = 0; dy < taps; dy++) {
                    for (let dx = 0; dx < taps; dx++) {
                        total += tile[((top + dy) * size + left + dx) * 4 + c];
                    }
                }
                const mean = Math.round(total / (taps * taps));
                // Leave headroom for adding signed weathering in packed RGB.
                packed |= (c === 3 ? mean : Math.max(12, Math.min(243, mean))) << (8 * c);
            }
            const p = y * row + x, q = p + pixels * row;
            result[p] = result[p + pixels] = result[q] = result[q + pixels] = packed;
        }
    }
    return result;
}

// Two scales of weathering. Sample the broader field once per patch corner,
// then interpolate its value in fixed point as the scan advances.
function wear(x, y) {
    const u = Math.floor(x / 7), v = Math.floor(y / 7);
    const fx = x / 7 - u, fy = y / 7 - v;
    const top = (hash(u, v) & 255) * (1 - fx) + (hash(u + 1, v) & 255) * fx;
    const bottom = (hash(u, v + 1) & 255) * (1 - fx) + (hash(u + 1, v + 1) & 255) * fx;
    return (top * (1 - fy) + bottom * fy - 127.5) / 16 + ((hash(x, y) >>> 24) - 127.5) / 40;
}

// x,y are the upper-left corner in integral world metres (east, north).
// Return one RGBA image per CSS plane, optionally reusing previous allocations.
export function createRoadMixer(tiles, pixels) {
    const [base, chips, tips] = tiles.map(tile => filteredTile(tile, pixels));
    const step = pixels / 2, stride = pixels * 2;
    const masks = patchMasks(step);
    const offsets = new Int32Array(4);
    function phase(x, y) {
        const h = hash(x, y);
        // Allow half a tile on either side of an anchor. Neighbouring cells
        // sampling that anchor agree exactly on the texture coordinates.
        return (h & 65535) % pixels + ((h >>> 16) % pixels) * stride;
    }
    return function mix(x, y, size = 8, layers = 3, out = []) {
        const width = size * pixels;
        const buffers = [];
        for (let i = 0; i < layers; i++) {
            if (out[i]?.length !== width * width * 4) out[i] = new Uint8ClampedArray(width * width * 4);
            buffers.push(new Uint32Array(out[i].buffer, out[i].byteOffset, width * width));
        }
        out.length = layers;
        const [binder, stones, peaks] = buffers;
        for (let by = 0; by < size * 2; by++) {
            const v = by - 2 * y;
            for (let bx = 0; bx < size * 2; bx++) {
                const u = bx + 2 * x;
                offsets[0] = phase(u, v) + step * (stride + 1);
                offsets[1] = phase(u + 1, v) + step * stride;
                offsets[2] = phase(u, v + 1) + step;
                offsets[3] = phase(u + 1, v + 1);
                let m = ((hash(u, v) >>> 10) & 15) * step * step;
                const a = wear(u, v), b = wear(u + 1, v);
                const c = wear(u, v + 1), d = wear(u + 1, v + 1);
                for (let j = 0; j < step; j++) {
                    const f = (j + .5) / step;
                    const left = a + f * (c - a), right = b + f * (d - b);
                    const delta = Math.round((right - left) * 4096 / step);
                    let tone = Math.round(left * 4096 + delta * .5 + 2048);
                    let dest = (by * step + j) * width + bx * step;
                    for (let i = 0; i < step; i++, dest++, tone += delta) {
                        const src = offsets[masks[m++]] + j * stride + i;
                        const shift = (tone >> 12) * 0x010101;
                        binder[dest] = base[src] + shift;
                        if (layers > 1) stones[dest] = chips[src] + shift;
                        if (layers > 2) peaks[dest] = tips[src] + shift;
                    }
                }
            }
        }
        return out;
    };
}
