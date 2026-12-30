import test from "node:test";
import assert from "node:assert/strict";
import { cities, metersPerDegree } from "../function/cities.js";
import { geojsonToIndices } from "../function/algorithm/earcut.js";
import { overviewExtent, overviewBounds, overviewPan, overviewZoomLimit, orbitExtent,
    compactPart, CityGeometry } from "../function/city-overview.js";

test("classic dashboard grows beyond the study window and never drops a previously requested side", () => {
    const initial = overviewExtent(1400, 2.31);
    const wide = overviewExtent(19300, 2.31, 0, 0, initial);
    assert.deepEqual(wide, [14000, 6000, 14000, 7000]);
    assert.equal(overviewZoomLimit(2.31, 19300), 19300);
    assert.deepEqual(overviewExtent(500, 1, 0, 0, wide), wide);
    const shifted = overviewExtent(19300, 2.31, ...overviewPan(19300, 2.31, -60000, 65000), wide);
    assert.deepEqual(shifted, [15000, 6000, 14000, 15000]);
    for (const { center } of Object.values(cities)) {
        const [mx, my] = metersPerDegree(center[1]);
        const b = overviewBounds(center, wide);
        assert.equal(Math.round((b.maxLon - b.minLon) * mx), 28000);
        assert.equal(Math.round((b.maxLat - b.minLat) * my), 13000);
    }
});

test("off-centre zoom, portrait and ultrawide frustum corners stay covered", () => {
    for (const aspect of [.65, 16 / 9, 2.31, 3.5]) {
        const limit = overviewZoomLimit(aspect, 19300);
        if (aspect === 3.5) assert.ok(limit < 19300);
        for (const zoom of [1400, 8200, limit]) {
            const height = zoom * Math.sin(1.15), back = zoom * Math.cos(1.15);
            const pitch = Math.atan2(height + 60 * Math.tan(1.15 * .35), back + 60);
            for (const dir of [-1, 0, 1]) {
                const [x, y] = overviewPan(zoom, aspect, dir * 50000, -dir * 50000);
                const bounds = overviewExtent(zoom, aspect, x, y, overviewExtent(1400, aspect));
                assert.ok(bounds.every(n => n <= 15000));
                const [w, s, e, n] = bounds;
                for (const v of [-1, 1]) {
                    const ray = pitch + v * Math.PI / 12;
                    const dy = height / Math.tan(ray) - back;
                    const dx = aspect * height * Math.sin(Math.PI / 12) / Math.sin(ray);
                    assert.ok(x - dx >= -w && x + dx <= e && y + dy >= -s && y + dy <= n);
                }
            }
        }
    }
});

test("opening the assistant prepares a full revolution while retaining previous geometry", () => {
    const small = overviewExtent(1400, 1.7);
    const reach = orbitExtent([0, 0], 3780, 3024, Math.PI / 7.5, 1.7, small);
    assert.ok(reach.every((n, i) => n > small[i] && n === reach[0]));
    assert.deepEqual(orbitExtent([0, 0], 3780, 3024, Math.PI / 7.5, 1.7, reach), reach);
});

test("shared corner pairs close each ring separately and preserve cap winding and exterior facades", () => {
    const outer = [[0,0], [8,0], [8,8], [0,8]], hole = [[2,2], [2,4], [4,4], [4,2]];
    const [part] = geojsonToIndices({ geometry: { type: "Polygon", coordinates: [outer, hole] } });
    const walls = [];
    const mesh = compactPart(part, [...outer, ...hole], 12, [0,0,8,8], 11, (a,b) => walls.push([a,b]));
    const { indices, positions_and_normals: vertices } = mesh;
    assert.equal(walls.length, 4);
    assert.equal(mesh.meta.vertexCount, 20);
    assert.equal(indices.length, 2 * part.indices.length + 48);
    assert.deepEqual([...indices.slice(0, 6)], [2*part.indices[0]+1, 2*part.indices[1]+1,
        2*part.indices[2]+1, 2*part.indices[0], 2*part.indices[2], 2*part.indices[1]]);
    assert.deepEqual([...indices.slice(-30, -24)], [6,16,17,6,17,7]);
    assert.deepEqual([...indices.slice(-6)], [14,18,19,14,19,15]);
    assert.deepEqual([...vertices.slice(-8)], [2,2,0,3,2,2,12,3]);
    assert.equal(vertices[16 * 4 + 3], 13);
});

test("paged uploads rebase within a page, reset on overflow and keep pick IDs and formats", () => {
    const pages = new CityGeometry((name, size) => ({name, size, bytes: new Uint8Array(size)}),
        (buffer, offset, data) => buffer.bytes.set(data, offset), 256);
    for (let id = 1; id <= 3; id++) {
        pages.add(compactPart({indices:[0,1,2]}, [[0,0],[1,0],[1,1]], 12, [0,0,1,1], 1, () => {}), id);
        pages.flush();
    }
    const [a,b] = pages.pages;
    assert.equal(a.format, "uint16");
    assert.equal(new Uint16Array(a.indices.bytes.buffer)[24], 9);
    assert.equal(new Uint16Array(b.indices.bytes.buffer)[0], 1);
    assert.deepEqual([...new Uint32Array(a.vertexId.bytes.buffer)], [...Array(8).fill(1), ...Array(8).fill(2)]);
    assert.equal(new Uint32Array(b.vertexId.bytes.buffer)[0], 3);
    const huge = compactPart({ indices:[0,1,32767] }, Array(32768).fill([0,0]), 12, [0,0,1,1], 2, () => {});
    pages.add(huge, 4);
    pages.flush();
    assert.equal(pages.pages[2].format, "uint32");
    const drawn = [];
    pages.draw({ setVertexBuffer() {}, setIndexBuffer() {}, drawIndexed(...args) { drawn.push(args); } });
    assert.deepEqual(drawn, [[48,1,0], [24,1,0], [6,1,0]]);
});
