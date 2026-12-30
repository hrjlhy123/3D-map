import test from "node:test";
import assert from "node:assert/strict";
import { latLngToCell } from "h3-js";
import { exactHit } from "../function/algorithm/footprint-reference.js";
import { extent, gridSpec, makeIndex, strTree } from "../function/algorithm/spatial-index.js";
import { footprintOverlaps } from "../function/algorithm/tile-query.js";
import { cities } from "../function/cities.js";

const box = (l, b, r, t) => ({ minLon: l, minLat: b, maxLon: r, maxLat: t });
const ring = (l, b, r, t) => [[l, b], [r, b], [r, t], [l, t], [l, b]];
const polygon = (...rings) => ({ geometry: { type: "Polygon", coordinates: rings } });

test("closed rectangle intersects edges and vertices, excludes a courtyard", () => {
    const building = polygon(ring(0, 0, 10, 10), ring(2, 2, 8, 8));
    assert.equal(exactHit(building, box(3, 3, 4, 4)), false);
    assert.equal(footprintOverlaps(building, box(3, 3, 4, 4)), true);
    assert.equal(exactHit(building, box(2, 3, 4, 4)), true);
    assert.equal(exactHit(building, box(10, 10, 11, 11)), true);
    assert.equal(exactHit(building, box(9, -4, 11, 15)), true);
    assert.equal(exactHit(building, box(10.00001, 1, 11, 2)), false);
});

test("multipart footprints, diagonal envelope false positive and invalid rings", () => {
    const multi = { geometry: { type: "MultiPolygon", coordinates: [[ring(0, 0, 1, 1)], [ring(5, 5, 6, 6)]] } };
    assert.equal(exactHit(multi, box(2, 2, 3, 3)), false);
    assert.equal(exactHit(multi, box(5, 5, 6, 6)), true);
    assert.equal(exactHit(polygon([[0, 0], [5, 0], [0, 5], [0, 0]]), box(4, 4, 5, 5)), false);
    assert.equal(exactHit(polygon([[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]), box(0, 0, 1, 1)), null);
    assert.equal(exactHit(polygon([[0, 0], [1, 1], [1, 0]]), box(0, 0, 1, 1)), null);
    assert.equal(exactHit(polygon(ring(0, 0, 1, 1), ring(2, 2, 3, 3)), box(0, 0, 1, 1)), null);
});

test("long building in a nonoverlapping home cell is found by member envelopes and STR", () => {
    const city = cities.detroit;
    const [lon, lat] = city.center;
    const building = polygon(ring(lon - .04, lat, lon + .04, lat + .0001));
    const bbox = box(lon + .0399, lat, lon + .04, lat + .0001);
    const home = latLngToCell(lat + .00005, lon, 7);
    for (const res of [7, 8]) {
        for (const strategy of ["overlap", "envelope", "grid-envelope", "strtree"]) {
            const index = makeIndex(city, strategy, res);
            index.add(extent(building), home, 7);
            assert.equal(index.select(bbox).get(home)?.has(7) ?? false, strategy !== "overlap");
        }
        const grid = gridSpec(city, res);
        assert.ok(grid.side > 0);
        assert.ok(grid.side > gridSpec(city, res + 1).side);
    }
});

test("packed STRtree retains edge contacts at multiple levels", () => {
    const entries = Array.from({ length: 300 }, (_, i) => ({ box: [i, i, i + 1, i + 1], i }));
    const search = strTree(entries, 4);
    assert.deepEqual(search([42, 42, 43, 43]).map(node => node.i).sort(), [41, 42, 43]);
    assert.equal(search([400, 400, 401, 401]).length, 0);
});
