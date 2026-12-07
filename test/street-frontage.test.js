import test from "node:test";
import assert from "node:assert/strict";
import { buildSetbackMesh } from "../function/setback-mesh.js";

function footprint(x, y, right, top) {
    return [x,y,right,y, right,y,right,top, right,top,x,top, x,top,x,y];
}

// Inspect the curb where its vertical face touches the asphalt. Undo the
// district's rotation so exactly the same street checks apply at any angle.
function curbs(edges, angle = 0) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const rotated = [];
    for (let i = 0; i < edges.length; i += 2) {
        const x = edges[i], y = edges[i + 1];
        rotated.push(c*x - s*y, s*x + c*y);
    }
    const { vertices: v, indices } = buildSetbackMesh(rotated, -56, -56, 56, 56);
    const segments = [];
    for (let i = 0; i < indices.length; i += 3) {
        const bottom = [];
        for (let j = 0; j < 3; j++) {
            const k = 7 * indices[i + j];
            if (v[k + 2] === 0) bottom.push(c*v[k] + s*v[k+1], c*v[k+1] - s*v[k]);
        }
        if (bottom.length === 4) segments.push(bottom);
    }
    return segments;
}

function streetEdge(segments, x) {
    let nearest = Infinity;
    for (const [a,b,c,d] of segments) {
        if ((x < a) !== (x < c)) nearest = Math.min(nearest, b + (d-b) * (x-a) / (c-a));
    }
    return nearest;
}

for (const degrees of [0, 27]) {
    test(`staggered facades share a straight street edge at ${degrees} degrees`, () => {
        const edges = [0, 2.8, .4, 3, 0].flatMap((front, i) => {
            const x = -34.5 + i * 14.5;
            return footprint(x, front, x + 11, 19);
        });
        const segments = curbs(edges, degrees * Math.PI / 180);
        const samples = [];
        for (let x = -31; x <= 31; x += .5) samples.push(streetEdge(segments, x));
        const low = Math.min(...samples), high = Math.max(...samples);
        assert.ok(low > -5 && high < -1, `curb must stay in front of all buildings (${low}…${high} m)`);
        assert.ok(high - low < .4, `curb wanders by ${high - low} m along a straight row`);
    });
}

test("an open intersection has rounded corners and two uninterrupted road corridors", () => {
    const segments = curbs([-36, 9].flatMap(x =>
        [-36, 9].flatMap(y => footprint(x, y, x + 27, y + 27))));
    assert.ok(segments.length);
    const turns = [0, 90];
    for (const [x,y,u,v] of segments) {
        assert.ok((Math.min(x,u) > 4 || Math.max(x,u) < -4) &&
            (Math.min(y,v) > 4 || Math.max(y,v) < -4), "curb crosses an open street");
        // Tangents at the SW corner of the NE block should sweep from a
        // horizontal to a vertical edge without a single sharp bevel.
        if (Math.min(x,y,u,v) > 4 && Math.max(x,y,u,v) < 13) {
            turns.push(Math.atan2(Math.abs(v-y), Math.abs(u-x)) * 180 / Math.PI);
        }
    }
    turns.sort((a,b) => a - b);
    for (let i = 1; i < turns.length; i++) {
        assert.ok(turns[i] - turns[i-1] < 35, `abrupt corner between ${turns[i-1]}° and ${turns[i]}°`);
    }
});

test("a deep access lane remains open inside a U-shaped block", () => {
    const segments = curbs([
        ...footprint(-22, -20, -7, 22),
        ...footprint(7, -20, 22, 22),
        ...footprint(-7, 12, 7, 22),
    ]);
    for (let x = -2; x <= 2; x++) {
        const end = streetEdge(segments, x);
        assert.ok(end > 6 && end < 12, `lane ends at ${end} m`);
    }
});

test("a recessed entrance is paved while a wider side street remains open", () => {
    // Both blocks have a 7 m wide, 3.5 m deep recess. A 14 m gap separates them.
    const segments = curbs([-35, 7].flatMap(x => {
        const corners = [[0,0], [9,0], [9,3.5], [16,3.5], [16,0], [28,0], [28,19], [0,19]];
        return corners.flatMap(([a,b], i) => {
            const [u,v] = corners[(i + 1) % corners.length];
            return [x+a,b,x+u,v];
        });
    }));
    for (const x of [-35, 7]) {
        const edge = streetEdge(segments, x + 5);
        assert.ok(Number.isFinite(edge));
        for (let i = 9; i <= 16; i += .5) {
            assert.ok(Math.abs(streetEdge(segments, x + i) - edge) < .4, "curb follows a recessed door");
        }
    }
    for (let x = -3; x <= 3; x++) assert.equal(streetEdge(segments, x), Infinity);
});
