import test from "node:test";
import assert from "node:assert/strict";
import { createAsphalt, createAsphaltLayers } from "../function/asphalt.js";

const { size, data } = createAsphalt();
function sample(x, y, channel = 0) {
    return data[4 * (((y + size) % size) * size + (x + size) % size) + channel];
}

test("the default asphalt tile is deterministic and fits in 64 KiB", () => {
    assert.equal(size, 128);
    assert.equal(data.byteLength, 65536);
    assert.deepEqual(createAsphalt().data, data);
    assert.throws(() => createAsphalt(127), RangeError);
    assert.throws(() => createAsphalt(1024), RangeError);
});

test("asphalt normals follow the packed depth across both tile seams", () => {
    for (const x of [0, 1, size - 1]) {
        for (let y = 0; y < size; y++) {
            for (const [u, v] of [[x, y], [y, x]]) {
                const dx = (sample(u + 1, v) - sample(u - 1, v)) / 510 * size * 0.012;
                const dy = (sample(u, v + 1) - sample(u, v - 1)) / 510 * size * 0.012;
                const len = Math.hypot(dx, dy, 1);
                assert.ok(Math.abs(sample(u, v, 2) / 255 * 2 - 1 - dx / len) <= 1 / 255);
                assert.ok(Math.abs(sample(u, v, 3) / 255 * 2 - 1 - dy / len) <= 1 / 255);
            }
        }
    }
});

test("relaxed cones admit entry into stones but stop at sampled exits", () => {
    let wider = 0, exits = 0;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const ratio = sample(x, y, 1) / 255 * 0.125 * size;
            assert.ok(ratio > 0);
            const d = sample(x, y);
            const entry = sample(x + 1, y);
            if (entry >= d) continue;
            const width = ratio * (d - entry) / 255;
            if (width > 1) wider++;
            // A ray passing through (1, entry) reaches (2, 2*entry).
            // If already outside there, linear filtering puts the exit
            // immediately after the entry, limiting the radius to one texel.
            if (sample(x + 2, y) > 2 * entry) {
                assert.ok(width <= 1 + 1e-6);
                exits++;
            }
        }
    }
    assert.ok(wider > 0 && exits > 0);
});

test("CSS asphalt has opaque binder, feathered aggregate and a cooler slate finish", () => {
    const layers = createAsphaltLayers();
    assert.equal(layers.length, 3);
    for (const layer of layers) {
        assert.ok(layer instanceof Uint8ClampedArray);
        assert.equal(layer.byteLength, size * size * 4);
    }
    const [base, chips, tips] = layers;
    let sum = 0, sum2 = 0, partialChips = 0, partialTips = 0;
    for (let p = 0; p < data.length; p += 4) {
        assert.equal(base[p + 3], 255);
        assert.ok(base[p] < base[p + 1] && base[p + 1] < base[p + 2]);
        const a = chips[p + 3] / 255, b = tips[p + 3] / 255;
        assert.ok(b <= a);
        if (a > 0 && a < 1) partialChips++;
        if (b > 0 && b < 1) partialTips++;
        if (data[p] > 180) assert.equal(a, 0);
        if (data[p] < 80) assert.equal(b, 1);
        const red = (base[p] * (1 - a) + chips[p] * a) * (1 - b) + tips[p] * b;
        sum += red;
        sum2 += red * red;
    }
    const n = size * size;
    assert.ok(partialChips > n * 0.05 && partialTips > n * 0.05);
    assert.ok(Math.abs(sum / n - 92) < 4);
    assert.ok(Math.sqrt(sum2 / n - (sum / n) ** 2) > 12);
});
