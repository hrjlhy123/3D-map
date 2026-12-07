import { createAsphaltLayers } from "./asphalt.js";
import { createWallTiles } from "./wall-tiles.js";

// Average each wall layer independently.
export function mipChain({ size, layers = 1, data }) {
    const levels = [data];
    while (size > 1) {
        const next = new Uint8Array(data.length / 4);
        const stride = size * 4;
        let out = 0;
        for (let y = 0; y < size * layers; y += 2) {
            for (let x = 0; x < stride; x += 8) {
                const p = y * stride + x;
                for (let c = p; c < p + 4; c++) {
                    next[out++] = (data[c] + data[c+4] + data[c+stride] + data[c+stride+4] + 2) >> 2;
                }
            }
        }
        size /= 2;
        levels.push(next);
        data = next;
    }
    return levels;
}

export function generateSurfaceMaps() {
    return [createAsphaltLayers(), mipChain(createWallTiles())];
}
