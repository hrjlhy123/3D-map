import { makeCones } from "./asphalt.js";

// One 1.28 m slab, sampled at 1 cm intervals. The grout is centred on
// each repeat boundary, so the two half joints meet under linear filtering.
const SIZE = 128;
const RELIEF = .018;

export function pavingLevels() {
    const depth = new Uint8Array(SIZE * SIZE);
    const base = new Uint8Array(depth.length * 4);
    let state = 0x721b8169;
    const random = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 4294967296;
    };
    for (let i = 0; i < depth.length; i++) {
        const x = i % SIZE, y = (i - x) / SIZE;
        const edge = Math.min(x, y, SIZE - 1 - x, SIZE - 1 - y);
        const grain = random() + random();
        const pore = random() < .044 ? random() * 57 : 0;
        depth[i] = edge === 0 ? 233 + grain * 11 :
            edge === 1 ? 102 + grain * 15 + pore :
            edge === 2 ? 23 + grain * 8 + pore : 4 + grain * 8 + pore;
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
    const sampler = device.createSampler({
        addressModeU: "repeat", addressModeV: "repeat",
        minFilter: "linear", magFilter: "linear", mipmapFilter: "linear",
    });
    return { texture, sampler };
}
