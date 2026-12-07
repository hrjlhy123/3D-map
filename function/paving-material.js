import { makeCones } from "./asphalt.js";

// One 1.28 m slab, sampled at 1 cm intervals. The grout is centred on
// each repeat boundary, so the two half joints meet under linear filtering.
const SIZE = 128;
const RELIEF = .028;

function randomSource(seed) {
    return () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}

function periodicNoise(size, cells, random) {
    const points = Array.from({ length: cells ** 2 }, random);
    const step = cells / size;
    const fade = t => t * t * (3 - 2 * t);
    const mix = (a, b, t) => a + (b - a) * t;
    return (x, y) => {
        const u = x * step, v = y * step;
        const i = Math.floor(u), j = Math.floor(v);
        const col = (i + 1) % cells, next = ((j + 1) % cells) * cells;
        const row = j * cells;
        const s = fade(u - i), t = fade(v - j);
        return mix(mix(points[row + i], points[row + col], s),
            mix(points[next + i], points[next + col], s), t);
    };
}

export function pavingLevels() {
    const depth = new Uint8Array(SIZE * SIZE);
    const base = new Uint8Array(depth.length * 4);
    const random = randomSource(0x721b8169);
    const wear = periodicNoise(SIZE, 21, random);
    const casting = periodicNoise(SIZE, 6, random);
    for (let i = 0; i < depth.length; i++) {
        const x = i % SIZE, y = (i - x) / SIZE;
        const sideX = Math.min(x, SIZE - 1 - x);
        const sideY = Math.min(y, SIZE - 1 - y);
        // Carry the same eroded lip across the two sides of each joint.
        const chips = sideX < sideY ? wear(0, y) : wear(x, 0);
        const edge = Math.min(sideX, sideY);
        const bevel = Math.max(0, 1 - edge / (2.4 + 1.25 * chips));
        const grain = 7 + 16 * casting(x, y) + 7 * random();
        const pore = edge > 3 && random() < .045 ? 7 + 22 * random() : 0;
        depth[i] = Math.round(219 * bevel ** 1.42 + grain + pore);
    }

    // Same depth, relaxed cone ratio and XY normal packing as asphalt.
    // The normals point toward increasing depth, including at tile seams.
    makeCones(depth, SIZE, base);
    const scale = RELIEF / (.02 * 255);
    for (let i = 0; i < depth.length; i++) {
        const x = i % SIZE, row = i - x;
        const dx = depth[row + (x + 1) % SIZE] - depth[row + (x + SIZE - 1) % SIZE];
        const dy = depth[(i + SIZE) % depth.length] - depth[(i + depth.length - SIZE) % depth.length];
        const factor = 127 * scale / Math.sqrt(1 + scale * scale * (dx * dx + dy * dy));
        base[i * 4] = depth[i];
        base[i * 4 + 2] = Math.round(128 + factor * dx);
        base[i * 4 + 3] = Math.round(128 + factor * dy);
    }

    const levels = [base];
    for (let width = SIZE; width > 1; width /= 2) {
        const previous = levels.at(-1);
        const next = new Uint8Array(width * width);
        for (let y = 0; y < width; y += 2) {
            for (let x = 0; x < width; x += 2) {
                const first = 4 * (y * width + x);
                for (let c = 0; c < 4; c++) {
                    const i = first + c, j = i + 4 * width;
                    const a = previous[i], b = previous[i + 4], d = previous[j], e = previous[j + 4];
                    // Averaging cone widths can skip a narrow groove.
                    next[y * width + x * 2 + c] = c === 1 ?
                        Math.min(a, b, d, e) : Math.round((a + b + d + e) / 4);
                }
            }
        }
        levels.push(next);
    }
    return levels;
}

// R8 albedo for pores, light mineral grains and mottled cement paste.
// This finer map is shared by the slabs and curb, independently of the height field.
export function concreteGrainLevels() {
    const random = randomSource(0x9f626b4f);
    const paste = periodicNoise(SIZE, 6, random);
    const sand = periodicNoise(SIZE, 29, random);
    const base = new Uint8Array(SIZE * SIZE);
    for (let i = 0; i < base.length; i++) {
        const x = i % SIZE, y = (i - x) / SIZE;
        const speck = random();
        const mineral = speck < .06 ? 35 + 54 * random() : speck > .92 ? -32 - 68 * random() : 0;
        base[i] = Math.max(0, Math.min(255, Math.round(
            128 + (paste(x, y) - .5) * 96 + (sand(x, y) - .5) * 75 + mineral)));
    }
    const levels = [base];
    for (let width = SIZE; width > 1; width /= 2) {
        const prev = levels.at(-1);
        const next = new Uint8Array(width * width / 4);
        for (let y = 0; y < width; y += 2) {
            for (let x = 0; x < width; x += 2) {
                const i = y * width + x;
                next[(y * width / 2 + x) / 2] = Math.round(
                    (prev[i] + prev[i + 1] + prev[i + width] + prev[i + width + 1]) / 4);
            }
        }
        levels.push(next);
    }
    return levels;
}

export function createPavingMaterial(device) {
    const levels = pavingLevels();
    const texture = device.createTexture({
        label: "Setback concrete depth, relaxed cones and normals",
        size: [SIZE, SIZE], format: "rgba8unorm", mipLevelCount: levels.length,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    levels.forEach((data, mipLevel) => {
        const width = SIZE >> mipLevel;
        device.queue.writeTexture({ texture, mipLevel }, data, { bytesPerRow: width * 4 }, [width, width]);
    });
    const grains = concreteGrainLevels();
    const grainTexture = device.createTexture({
        label: "Concrete aggregate and pores",
        size: [SIZE, SIZE], format: "r8unorm", mipLevelCount: grains.length,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    grains.forEach((data, mipLevel) => {
        const width = SIZE >> mipLevel;
        device.queue.writeTexture({ texture: grainTexture, mipLevel }, data, { bytesPerRow: width }, [width, width]);
    });
    const sampler = device.createSampler({
        addressModeU: "repeat", addressModeV: "repeat",
        minFilter: "linear", magFilter: "linear", mipmapFilter: "linear",
    });
    return { texture, grainTexture, sampler };
}
