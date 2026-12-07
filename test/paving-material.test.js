import test from "node:test";
import assert from "node:assert/strict";
import { concreteGrainLevels, pavingLevels } from "../function/paving-material.js";

const levels = pavingLevels();
const size = 128;
const sample = (x, y, c = 0) =>
    levels[0][((y + size) % size * size + (x + size) % size) * 4 + c];

test("paving repeats across the centre of a bevel with wrap-aware normals", () => {
    for (let t = 3; t < size - 3; t++) {
        for (const axis of [0, 1]) {
            const read = (pos, c) => axis ? sample(t, pos, c) : sample(pos, t, c);
            for (const p of [-1, 0]) {
                const step = p < 0 ? -1 : 1;
                assert.ok(read(p) > read(p + step));
                assert.ok(read(p + step) > read(p + step * 2));
                const slope = read(p + 1) - read(p - 1);
                assert.equal(Math.sign(read(p, axis + 2) - 128), Math.sign(slope));
            }
        }
    }
});

test("paving cones allow a single entry while bounding immediate exits", () => {
    let wider = 0, exits = 0;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const ratio = sample(x, y, 1) / 255 * .125 * size;
            assert.ok(ratio > 0);
            const depth = sample(x, y), entry = sample(x + 1, y);
            if (depth <= entry) continue;
            const radius = ratio * (depth - entry) / 255;
            if (radius > 1) wider++;
            if (sample(x + 2, y) > 2 * entry) {
                assert.ok(radius <= 1);
                exits++;
            }
        }
    }
    assert.ok(wider > 0 && exits > 0);
});

test("paving mips use minimum cone widths and filter relief and normals", () => {
    assert.deepEqual(levels, pavingLevels());
    assert.equal(levels.reduce((n, level) => n + level.byteLength, 0), 87380);
    for (let l = 1; l < levels.length; l++) {
        const width = size >> l;
        const previous = levels[l - 1];
        assert.equal(levels[l].length, width * width * 4);
        for (let p = 0; p < width * width; p++) {
            const x = p % width, y = (p - x) / width;
            for (let c = 0; c < 4; c++) {
                const i = (y * 4 * width + 2 * x) * 4 + c;
                const j = i + width * 8;
                const q = [previous[i], previous[i + 4], previous[j], previous[j + 4]];
                const expected = c === 1 ? Math.min(...q) : Math.round(q.reduce((a, b) => a + b) / 4);
                assert.equal(levels[l][4 * p + c], expected);
            }
        }
    }
});

test("concrete grain stays within a single-channel mip chain", () => {
    const grain = concreteGrainLevels();
    assert.deepEqual(grain, concreteGrainLevels());
    assert.deepEqual(grain.map(level => level.length), levels.map(level => level.length / 4));
    assert.ok(Math.min(...grain[0]) < 60 && Math.max(...grain[0]) > 196);
    assert.ok(Math.abs(grain.at(-1)[0] - 128) < 10);
});
