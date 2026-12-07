import test from "node:test";
import assert from "node:assert/strict";
import { FacadeIndex, buildFacades, createFacadeRenderer } from "../function/facades.js";

// Camera on the ground looking north, with east on the right and Z up.
const eye = [0, 0, 2];
const view = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, -2, 0, 1];
const projection = [2, 0, 0, 0, 0, 4];
const ROOM_FLAG = 1 << 23;
function nearbyBlock() {
    const index = new FacadeIndex();
    index.add([-8, 26], [8, 26], 16, 42, 11);
    index.add([8, 32], [-8, 32], 16, 43, 12); // Facing away
    index.add([0, 2], [0, 2], 8, 44, 13); // Degenerate edge
    index.add([-8, 800], [8, 800], 20, 45, 14);
    return index;
}

test("only nearby front-facing walls generate stable, solid details with the parent ID", () => {
    const walls = nearbyBlock().visible(eye, view, projection);
    assert.equal(walls.length, 1);
    const data = new Float32Array(12000);
    const count = buildFacades(walls, data);
    const repeat = new Float32Array(data.length);
    assert.equal(buildFacades(walls, repeat), count);
    assert.deepEqual(data, repeat);
    assert.ok(count > 100);
    const materials = new Set();
    for (let i = 0; i < count * 12; i += 12) {
        assert.equal(data[i + 8], 42);
        assert.ok(data[i + 3] > 0 && data[i + 6] > 0 && data[i + 7] > 0);
        assert.ok(data[i + 1] < 26);
        materials.add(data[i + 9] & 15);
    }
    assert.ok(materials.size >= 6);
    assert.equal(buildFacades(walls, new Float32Array(24)), 0);
});

test("building seeds vary window grids, entry construction and railing geometry independently", () => {
    function geometry(seed, minZ, maxZ) {
        const index = new FacadeIndex();
        index.add([-10, 26], [10, 26], 16, 42, seed);
        const data = new Float32Array(12000);
        const count = buildFacades(index.visible(eye, view, projection), data);
        const components = [];
        for (let i = 0; i < count * 12; i += 12) {
            if (data[i + 2] > minZ && data[i + 2] < maxZ) {
                components.push([...data.slice(i, i + 8)]);
            }
        }
        return JSON.stringify(components);
    }
    const variants = (seeds, low, high) => new Set(seeds.map(seed => geometry(seed, low, high))).size;
    assert.equal(variants([0, 1, 2, 3, 4], 5, 14), 5);
    assert.equal(variants([2, 17, 32], 0, 3.2), 3);
    assert.equal(variants([2, 262, 522], 3.3, 4.5), 3);
});

// Group the backing panes by their shared lintel height. The separate door
// leaf glass sits farther out and must not count as another opening.
function openingRows(seed, length) {
    const data = new Float32Array(12 * 5000);
    const count = buildFacades([{ s: [0, 26, length, 0, 16, 42, seed], k: 0, d2: 26 ** 2 }], data);
    const rows = new Map();
    for (let i = 0; i < count * 12; i += 12) {
        if ((data[i + 9] & 63) !== 0 || Math.abs(data[i + 3] - .045) > .00001) continue;
        const top = (data[i + 2] + data[i + 7]).toFixed(3);
        if (!rows.has(top)) rows.set(top, []);
        const x = data[i], halfWidth = data[i + 6];
        assert.ok(halfWidth > 0 && Math.abs(x) + halfWidth < length / 2 - .2);
        rows.get(top).push({ x, width: 2 * halfWidth, door: data[i + 2] - data[i + 7] < .2 });
    }
    return [...rows.values()];
}

test("upper floors share a building's pitch even on walls of different lengths", () => {
    const pitches = new Set();
    for (let seed = 0; seed < 60; seed += 5) { // Same facade family throughout
        const [, first, ...higher] = openingRows(seed, 24);
        const pitch = first[1].x - first[0].x;
        pitches.add(pitch.toFixed(3));
        for (const row of higher) assert.deepEqual(row, first);
        const [, other] = openingRows(seed, 19);
        for (let i = 1; i < other.length; i++) {
            assert.ok(Math.abs(other[i].x - other[i - 1].x - pitch) < .00001);
        }
    }
    assert.ok(pitches.size >= 6);
});

test("ground floors include sparse wide entrances, aligned bays and compact window-only walls", () => {
    let sparse = false, aligned = false;
    for (let seed = 0; seed < 32; seed++) {
        const [base, upper] = openingRows(seed, 18);
        const doors = base.filter(pane => pane.door);
        assert.equal(doors.length, 1);
        if (doors[0].width > 2.7 && base.length < upper.length) sparse = true;
        if (base.length === upper.length && base.every((pane, i) => pane.x === upper[i].x)) aligned = true;
        const [narrow] = openingRows(seed, 1.55);
        assert.equal(narrow.length, 1);
        assert.equal(narrow[0].door, false);
    }
    assert.ok(sparse && aligned);
});

test("all window panes keep their 64 room layouts across IDs, distances and quality tiers", () => {
    const data = new Float32Array(12 * 5000);
    const layouts = new Set();
    function rooms(seed, id, distance, quality = 3) {
        const wall = { s: [0, 26, 27, 0, 16, id, seed], k: 0, d2: distance ** 2 };
        const count = buildFacades([wall], data, quality);
        const packed = [];
        for (let i = 0; i < count * 12; i += 12) {
            const bits = data[i + 11];
            assert.equal(bits & 7, seed % 5);
            const window = (data[i + 9] & 63) === 0 && data[i + 2] - data[i + 7] > .2;
            assert.equal(Boolean(bits & ROOM_FLAG), window);
            if (!window) {
                assert.equal(bits, seed % 5);
                continue;
            }
            assert.ok(Number.isInteger(bits) && bits <= 0xffffff);
            assert.ok(Math.abs(data[i + 3] - .045) < .00001);
            layouts.add((bits >>> 3) & 63);
            packed.push(bits);
        }
        return packed;
    }
    for (let i = 0; i < 100; i++) {
        const seed = Math.imul(i, 0x45d9f3b) & 0xffffff;
        const near = rooms(seed, 1, 12);
        assert.ok(near.length > 0);
        assert.deepEqual(rooms(seed, 93, 42), near);
        assert.deepEqual(rooms(seed, 1, 165), near);
        assert.deepEqual(rooms(seed, 1, 218), near);
        assert.deepEqual(rooms(seed, 1, 405), near);
        for (let quality = 0; quality < 3; quality++) {
            assert.deepEqual(rooms(seed, 1, 12, quality), near);
            assert.deepEqual(rooms(seed, 1, 100 * (quality + 1), quality), near);
        }
    }
    assert.equal(layouts.size, 64);
});

test("glass finish is shared by a building's panes across walls, IDs, distances and quality levels", () => {
    const data = new Float32Array(12 * 5000);
    const finishes = new Set();
    let inserts = 0;
    for (let i = 0; i < 48; i++) {
        const seed = Math.imul(i, 0x45d9f3b) & 0xffffff;
        const building = new Set();
        for (const [quality, distance] of [[3, 12], [2, 35], [1, 180], [0, 90]]) {
            const id = 121 + quality;
            const wall = { s: [quality * 6, 26, 20, quality * -3, 16, id, seed], k: 0, d2: distance ** 2 };
            const count = buildFacades([wall], data, quality);
            let panes = 0;
            for (let j = 0; j < count * 12; j += 12) {
                const code = data[j + 9], material = code & 15;
                assert.equal(data[j + 8], id);
                assert.equal((code >>> 6) & 3, 3 - quality);
                if (material === 0 || material === 8) {
                    building.add(code >>> 8);
                    if (material === 8) inserts++;
                    else panes++;
                } else assert.equal(code >>> 8, 0);
            }
            assert.ok(panes > 1);
        }
        assert.equal(building.size, 1);
        finishes.add([...building][0]);
    }
    assert.deepEqual(finishes, new Set([0, 1, 2]));
    assert.ok(inserts > 0);
});

test("lighting follows neighbourhoods and keeps its colour across draw IDs and detail levels", () => {
    const data = new Float32Array(12 * 5000);
    function tones(x, y, seed, id, distance) {
        const wall = { s: [x, y, 24, 0, 23, id, seed], k: 0, d2: distance ** 2 };
        const count = buildFacades([wall], data);
        const result = [];
        for (let i = 0; i < count * 12; i += 12) {
            if ((data[i + 9] & 63) === 0 && data[i + 2] - data[i + 7] > .2) result.push(data[i + 10]);
        }
        return result;
    }
    const near = tones(-6, -300, 24, 1, 15);
    assert.ok(near.length > 0);
    assert.deepEqual(tones(-6, -300, 24, 84, 360), near);

    function sampleBlock(x, y) {
        const lights = [0, 0, 0, 0];
        let total = 0;
        for (let i = 0; i < 144; i++) {
            const east = x + 6 * (i % 12 - 5.5);
            const north = y + 6 * (Math.floor(i / 12) - 5.5);
            const seed = Math.imul(i, 0x45d9f3b) & 0xffffff;
            for (const tone of tones(east, north, seed, i, 360)) {
                assert.ok(tone >= -1 && tone <= 1);
                if (tone < 0) lights[Math.floor((-tone - .12) / .88 * 4)]++;
                total++;
            }
        }
        const lit = lights.reduce((a, b) => a + b);
        assert.ok(total > 4000);
        assert.ok(lights.every(n => n > lit * .2 && n < lit * .3));
        return lit / total;
    }
    // Finite samples can stray a few points from the local 30–75% target.
    const quiet = sampleBlock(0, -300), bright = sampleBlock(600, 600);
    assert.ok(quiet > .26 && quiet < .38);
    assert.ok(bright > .68 && bright < .79);
    assert.ok(Math.abs(sampleBlock(0, 0) - sampleBlock(6, 6)) < .04);
});

test("long wall ends keep each detail band through its fade and camera travel margin", () => {
    const data = new Float32Array(12 * 48000);
    const index = new FacadeIndex();
    const bands = distance => {
        const wall = { s: [0, distance, 96, 0, 18, 42, 11], k: 0, d2: distance ** 2 };
        const count = buildFacades([wall], data);
        const levels = new Set();
        for (let i = 0; i < count * 12; i += 12) {
            const code = data[i + 9];
            levels.add((code >>> 4) & 3);
            assert.ok((code & 15) <= 13);
            if (data[i + 11] & ROOM_FLAG) assert.equal(code & 63, 0);
        }
        return [...levels].sort();
    };
    assert.deepEqual(bands(140 + 48 + 5), [0, 1, 2]);
    assert.deepEqual(bands(196), [0, 1]);
    assert.deepEqual(bands(290 + 48 + 5), [0, 1]);
    assert.deepEqual(bands(346), [0]);
    index.add([-48, 474], [48, 474], 18, 42, 11);
    index.add([-48, 481], [48, 481], 18, 43, 11);
    assert.equal(index.visible(eye, view, projection).length, 1);
});

test("adaptive budgets preserve pane placement, lighting and room metadata while simplifying detail", () => {
    const data = new Float32Array(12 * 50000);
    const walls = Array.from({ length: 200 }, (_, id) => ({
        s: [0, 25, 27, 0, 21, id, id], k: 0, d2: 25 ** 2
    }));
    const budgets = [4800, 12000, 26000, 48000];
    let reference;
    for (const [quality, budget] of budgets.entries()) {
        const count = buildFacades(walls, data, quality);
        assert.ok(count > budget * .9 && count <= budget);
        const panes = [];
        let rooms = 0;
        for (let i = 0; i < count * 12; i += 12) {
            const code = data[i + 9];
            assert.equal((code >>> 6) & 3, 3 - quality);
            if (quality === 0) assert.ok(((code >>> 4) & 3) < 2);
            if (data[i + 8] === 0 && (code & 63) === 0) {
                panes.push([data[i], data[i + 2], data[i + 10], data[i + 11]]);
                if (data[i + 11] & ROOM_FLAG) rooms++;
            }
        }
        assert.ok(panes.length > 1);
        assert.equal(rooms, panes.length - 1); // One entrance on this wall.
        reference ??= panes;
        assert.deepEqual(panes, reference);
    }
    // A constrained view still fits the main openings, dropping trim first.
    const narrowBudget = new Float32Array(12 * 100);
    const count = buildFacades([walls[0]], narrowBudget);
    assert.ok(count > 0 && count <= 100);
    for (let i = 0; i < count * 12; i += 12) assert.equal((narrowBudget[i + 9] >>> 4) & 3, 0);
});

test("overhead view skips instances, picking shares the visible mesh, idle frames reuse it", () => {
    const uploads = [], draws = [];
    const allocations = [], released = [];
    const colorLayout = {}, pickLayout = {};
    const device = {
        createRenderPipeline(desc) {
            assert.equal(desc.layout, desc.fragment.entryPoint === "facadeColor" ? colorLayout : pickLayout);
            return desc.fragment.entryPoint;
        },
        createBuffer({ size }) {
            allocations.push(size);
            return { destroy: () => released.push(size) };
        },
        queue: { writeBuffer: (...args) => uploads.push(args[4]) }
    };
    const pass = {
        setPipeline(name) { this.pipeline = name; },
        setVertexBuffer() {},
        draw(vertices, count) { draws.push([this.pipeline, vertices, count]); }
    };
    const renderer = createFacadeRenderer(device, pickLayout, "bgra8unorm", {}, nearbyBlock(), colorLayout);
    const original = globalThis.GPUBufferUsage;
    try {
        globalThis.GPUBufferUsage = { VERTEX: 32, COPY_DST: 8 };
        renderer.update([0, 0, 1400], view, projection);
        renderer.draw(pass);
        assert.equal(uploads.length, 0);
        renderer.update(eye, view, projection);
        renderer.update(eye, view, projection);
        // The camera uniform advances the fade between geometry rebuilds.
        const slightZoom = [...projection];
        slightZoom[0] *= 1.01;
        slightZoom[5] *= 1.01;
        renderer.update([0, 2, 2], view, slightZoom);
        renderer.draw(pass);
        renderer.draw(pass, true);
        assert.equal(uploads.length, 1);
        renderer.update(eye, view, projection, 0);
        renderer.update(eye, view, projection, 0);
        renderer.draw(pass);
        renderer.draw(pass, true);
        assert.deepEqual(allocations, [48000 * 48, 4800 * 48]);
        assert.deepEqual(released, [48000 * 48]);
        assert.ok(uploads[1] < uploads[0]);
        renderer.update([0, 0, 1400], view, projection);
        renderer.draw(pass);
        assert.equal(uploads.length, 2);
        assert.deepEqual(draws, [
            ["facadeColor", 36, uploads[0] / 12],
            ["facadeId", 36, uploads[0] / 12],
            ["facadeColor", 36, uploads[1] / 12],
            ["facadeId", 36, uploads[1] / 12]
        ]);
    } finally {
        if (original === undefined) delete globalThis.GPUBufferUsage;
        else globalThis.GPUBufferUsage = original;
    }
});
