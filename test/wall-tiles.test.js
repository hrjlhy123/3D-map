import assert from "node:assert/strict";
import test from "node:test";
import { createWallTiles } from "../function/wall-tiles.js";

const { size, layers, data } = createWallTiles();
const layerBytes = size * size * 4;

test("32 repeatable wall layers fit a single 2 MiB RGBA8 base level", () => {
    assert.equal(size, 128);
    assert.equal(layers, 32);
    assert.ok(data instanceof Uint8Array);
    assert.equal(data.byteLength, 2 * 1024 * 1024);
    assert.deepEqual(createWallTiles().data, data);
});

test("each wall has distinct relief and keeps the building palette near neutral", () => {
    const patterns = new Set();
    for (let layer = 0; layer < layers; layer++) {
        const start = layer * layerBytes;
        let min = 255, max = 0, light = 0;
        const profile = [];
        for (let p = start; p < start + layerBytes; p += 4) {
            min = Math.min(min, data[p]);
            max = Math.max(max, data[p]);
            light += data[p + 1];
            if ((p - start) % (4 * 173) === 0) profile.push(data[p] >> 5);
        }
        patterns.add(profile.join(""));
        assert.ok(max - min >= 50, `insufficient depth in layer ${layer}`);
        assert.ok(Math.abs(light / (size * size) - 128) < 8, `brightness drift in layer ${layer}`);
    }
    assert.equal(patterns.size, layers);
});

test("edge normals use the opposite edge of the same layer at the POM scale", () => {
    for (let layer = 0; layer < layers; layer++) {
        const pixel = (x, y) => layer * layerBytes +
            ((y + size) % size * size + (x + size) % size) * 4;
        for (let i = 0; i < size; i++) {
            for (const [x, y] of [[0, i], [size - 1, i], [i, 0], [i, size - 1]]) {
                const dx = data[pixel(x + 1, y)] - data[pixel(x - 1, y)];
                const dy = data[pixel(x, y + 1)] - data[pixel(x, y - 1)];
                const dz = 255 * (2 * 2.4 / size) / .03;
                const length = Math.hypot(dx, dy, dz);
                assert.equal(data[pixel(x, y) + 2], Math.round(128 + dx / length * 127));
                assert.equal(data[pixel(x, y) + 3], Math.round(128 + dy / length * 127));
            }
        }
    }
});
