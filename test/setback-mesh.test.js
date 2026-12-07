import test from "node:test";
import assert from "node:assert/strict";
import { buildSetbackMesh } from "../function/setback-mesh.js";

const build = edges => buildSetbackMesh(edges, -12, -12, 40, 40);

function slabAt({ vertices, indices }, x, y) {
    const cross = (a, b) => (vertices[b] - vertices[a]) * (y - vertices[a+1])
        - (vertices[b+1] - vertices[a+1]) * (x - vertices[a]);
    for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i] * 7, b = indices[i+1] * 7, c = indices[i+2] * 7;
        if (vertices[a+6] === 0 && cross(a, b) >= 0 && cross(b, c) >= 0 && cross(c, a) >= 0) return true;
    }
    return false;
}

test("overlapping and neighbouring setbacks merge without a scalloped curb or internal lip", () => {
    for (const gap of [0, 3, 5, 5.6, 6]) {
        const mesh = build([0, 0, 9, 0, 9 + gap, 0, 25, 0]);
        for (let x = 8; x < 17; x += .2) {
            assert.ok(slabAt(mesh, x, 2.4) && slabAt(mesh, x, -2.4), `gap ${gap}, x ${x}`);
        }
        const v = mesh.vertices;
        for (let i = 0; i < v.length; i += 7) {
            if (v[i] > 1 && v[i] < 24 && v[i+6] === 2) assert.ok(Math.abs(v[i+1]) > 2.6);
        }
    }
});

test("street gaps and large holes remain open, independent of edge order", () => {
    const edges = [0, 0, 20, 0, 0, 20, 0, 0, 20, 20, 0, 20, 20, 0, 20, 20, 30, 0, 30, 20];
    const mesh = build(edges);
    assert.ok(slabAt(mesh, 21, 10));
    assert.ok(slabAt(mesh, 29, 10));
    assert.ok(!slabAt(mesh, 25, 10));
    assert.ok(!slabAt(mesh, 10, 10));
    assert.deepEqual(mesh, build([...edges.slice(8), ...edges.slice(0, 8)]));
});

test("slab, curb top, bevel and upright sides share a closed perimeter at street level", () => {
    const { vertices: v, indices: ids } = build([-18, -15, 50, 36, -2, 0, -2, 35]);
    assert.ok(v.length > 0 && v.every(Number.isFinite));
    assert.ok(ids.length % 3 === 0 && ids.every(i => i * 7 < v.length));
    const profiles = new Set();
    for (let i = 0; i < v.length; i += 7) {
        const normal = Math.hypot(v[i+3], v[i+4], v[i+5]);
        assert.ok(Math.abs(normal - 1) < .0001);
        profiles.add([v[i+6], Math.round(v[i+2] * 1000), Math.round(v[i+5] * 100)].join(","));
    }
    assert.deepEqual(profiles, new Set(["0,85,100", "1,85,100", "2,85,71", "2,60,71", "2,60,0", "2,0,0"]));
    for (let i = 0; i < ids.length; i += 3) {
        const type = v[ids[i] * 7 + 6];
        assert.equal(type, v[ids[i+1] * 7 + 6]);
        assert.equal(type, v[ids[i+2] * 7 + 6]);
    }
});

test("empty or remote edges generate no geometry", () => {
    assert.equal(build([]).vertices.length, 0);
    assert.equal(build([80, 0, 90, 4]).indices.length, 0);
});
