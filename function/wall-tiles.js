// One 2.4 m repeat, 3 cm maximum recess. Layer order is stable across runs.
// R = depth, G = brightness relative to 128, BA = tangent normal XY.
const FAMILIES = [
    // Number of bays and courses in each of the four patterns.
    [[8, 16], [10, 20], [6, 18], [4, 22]], // brick bonds
    [[3, 6], [4, 8], [2, 4], [5, 10]],    // split stone
    [[2, 2], [2, 4], [4, 2], [1, 2]],     // precast concrete
    [[1, 12], [1, 16], [1, 8], [1, 10]],  // overlapping siding
    [[16, 1], [8, 1], [12, 1], [6, 1]],   // metal profiles
    [[6, 6], [8, 4], [4, 8], [5, 5]],     // ceramic cladding
    [[6, 1], [10, 1], [8, 2], [4, 3]],    // boards and battens
    [[1, 1], [1, 1], [1, 1], [1, 1]],     // textured render
];

function noise(seed) {
    let h = Math.imul(seed ^ (seed >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
}

const clamp = x => Math.min(1, Math.max(0, x));
const bevel = (distance, width) => clamp(1 - (distance - .5) / width);

// Periodic value noise for chips, split faces and plaster. Reuse the field
// with a different phase for each material rather than resampling every layer.
function grainField(size) {
    const field = new Float32Array(size * size);
    for (const cells of [8, 16, 32]) {
        const grid = Float32Array.from({ length: cells * cells }, (_, i) => noise(i + cells * cells));
        for (let y = 0; y < size; y++) {
            const v = (y + .5) / size * cells;
            const row = Math.floor(v), fy = v - row;
            const a = row * cells, b = (row + 1) % cells * cells;
            for (let x = 0; x < size; x++) {
                const u = (x + .5) / size * cells;
                const i = Math.floor(u), j = (i + 1) % cells, fx = u - i;
                field[y * size + x] += ((grid[a+i] * (1-fx) + grid[a+j] * fx) * (1-fy)
                    + (grid[b+i] * (1-fx) + grid[b+j] * fx) * fy) / 3;
            }
        }
    }
    return field;
}

function paintRow(data, layer, size, grain, y) {
    const family = layer >> 2, variant = layer & 3;
    const [bays, rows] = FAMILIES[family][variant];
    let p = (layer * size + y) * size * 4;
    const v = (y + .5) / size * rows;
    const row = Math.floor(v), fy = v - row;
    const dy = Math.min(fy, 1 - fy) * 128 / rows;
    const gy = (y + layer * 31) % size * size;
    let cols = bays, shift = 0;
    if (family === 0) {
        if (variant === 2 && row % 2) cols *= 2;
        if (variant !== 1) shift = (row % 2) * .5;
    } else if (family === 1) {
        cols += (row + variant) % 3 - 1;
        shift = noise(layer * 73 + row) * .5 + .5;
    }
    for (let x = 0; x < size; x++, p += 4) {
        const u = (x + .5) / size * cols + shift;
        const col = Math.floor(u), fx = u - col;
        const dx = Math.min(fx, 1 - fx) * 128 / cols;
        const edge = Math.min(dx, dy);
        // Wrap the ID too, so a block split by the tile boundary matches.
        const block = noise(layer * 1024 + row * 32 + col % cols);
        const grainy = grain[gy + (x + layer * 17) % size];
        const grit = noise(p + 17);
        let depth, light;
        switch (family) {
            case 0: { // Running, stack, alternating header and long bonds.
                const mortar = bevel(edge + grit * .14, .86);
                depth = .18 + .08 * block + .52 * mortar + .05 * grit;
                light = 135 + 12 * block - 23 * mortar + 6 * grit;
                break;
            }
            case 1: {
                const joint = bevel(edge + .6 * grainy + .22 * grit, 1.6);
                depth = .29 + .15 * block + .53 * joint + .26 * grainy + .06 * grit;
                light = 131 + 10 * block - 25 * joint + 13 * grainy + 6 * grit;
                break;
            }
            case 2: {
                const tie = Math.max(0, 1 - ((dx - 4) ** 2 + (dy - 4) ** 2) / 2.8);
                const recess = Math.max(bevel(edge, 1.2), tie);
                depth = .14 + .6 * recess + .06 * grainy + .03 * grit;
                light = 130 - 28 * recess + 5 * block + 6 * grainy + 4 * grit;
                break;
            }
            case 3: {
                const lap = variant === 2 ? Math.max(fy, bevel(dy, 1.8)) : fy;
                const seam = bevel(dy, .9);
                depth = .1 + .52 * lap + .25 * seam + .04 * grainy;
                light = 136 - 12 * lap - 16 * seam + 7 * block + 3 * grit;
                break;
            }
            case 4: {
                const fold = variant === 0 ? .5 + .5 * Math.cos(fx * Math.PI * 2)
                    : variant === 1 ? 1 - bevel(dx, 1.4)
                    : variant === 2 ? clamp((dx - 1.6) * .55)
                    : Math.abs(fx * 2 - 1);
                depth = .1 + .68 * fold;
                light = 137 - 17 * fold + 4 * block;
                break;
            }
            case 5: {
                const grout = bevel(edge, 1.1);
                const facet = variant === 3 ? Math.max(Math.abs(fx-.5), Math.abs(fy-.5))
                    : .2 * bevel(edge, 2.8);
                depth = .12 + facet + grout * .32 + block * .06;
                light = 132 + 14 * block - 24 * grout - 7 * facet;
                break;
            }
            case 6: {
                const batten = bevel(dx, variant === 1 ? 1.1 : 2.3);
                const rail = rows > 1 ? bevel(dy, 2.2) : 0;
                const trim = Math.max(batten, rail);
                depth = .65 - .55 * trim + .05 * block + .04 * grainy;
                light = 123 + 14 * trim + 8 * block + 4 * grit;
                break;
            }
            default: {
                const rough = variant === 0 ? .16 * grit + .19 * grainy
                    : variant === 1 ? .08 * grit + .09 * grainy
                    : variant === 2 ? .41 * Math.abs(grainy) + .06 * grit
                    : .1 * Math.sin((u + .013 * grainy) * Math.PI * 40) + .07 * grit;
                depth = .34 + rough;
                light = 128 - 32 * rough + 4 * grit;
            }
        }
        data[p] = Math.round(clamp(depth) * 255);
        data[p + 1] = Math.round(light);
    }
}

function normals(data, layer, size) {
    // Derive from the exact quantized R sampled by POM, including seams.
    const scale = .03 * size / (2 * 2.4 * 255);
    const stride = size * 4;
    let p = layer * stride * size;
    for (let y = 0; y < size; y++) {
        const below = (y === 0 ? size - 1 : -1) * stride;
        const above = (y === size - 1 ? 1 - size : 1) * stride;
        for (let x = 0; x < size; x++, p += 4) {
            const left = x === 0 ? stride - 4 : -4;
            const right = x === size - 1 ? 4 - stride : 4;
            const nx = (data[p + right] - data[p + left]) * scale;
            const ny = (data[p + above] - data[p + below]) * scale;
            const inv = 127 / Math.sqrt(1 + nx * nx + ny * ny);
            data[p + 2] = Math.round(128 + nx * inv);
            data[p + 3] = Math.round(128 + ny * inv);
        }
    }
}

export function createWallTiles(size = 128) {
    const layers = FAMILIES.length * 4;
    const data = new Uint8Array(size * size * layers * 4);
    const grain = grainField(size);
    // Interleave patterns so the JIT sees all profiles before optimizing.
    for (let y = 0; y < size; y++) {
        for (let layer = 0; layer < layers; layer++) paintRow(data, layer, size, grain, y);
    }
    for (let layer = 0; layer < layers; layer++) normals(data, layer, size);
    return { size, layers, data };
}
