import test from "node:test";
import assert from "node:assert/strict";
import { BuildingDrawRanges } from "../function/building-draw-ranges.js";

// Camera two metres up, 90 degree square frustum, near 1 m and far 11 m.
const north = new Float32Array([
    1, 0, 0, 0,   0, 0, 1.1, 1,   0, 1, 0, 0,    0, -2, -1.1, 0,
]);
const east = new Float32Array([
    0, 0, 1.1, 1,   -1, 0, 0, 0,   0, 1, 0, 0,   0, -2, -1.1, 0,
]);

function draws(city) {
    const calls = [];
    city.draw({ drawIndexed(count, instances, first) {
        assert.equal(instances, 1);
        calls.push([first, count]);
    } });
    assert.equal(city.drawCount, calls.length);
    assert.equal(city.visibleIndexCount, calls.reduce((sum, [, count]) => sum + count, 0));
    return calls;
}

function batch(city, bounds) {
    for (let i = 0; i < 64; i++) city.add(bounds, 3, 6);
}

test("WebGPU near and far planes, side planes, and elevated roof intersections", () => {
    function seen(bounds, height = 3) {
        const city = new BuildingDrawRanges();
        city.add(bounds, height, 9);
        city.update(north);
        return draws(city).length > 0;
    }
    assert.equal(seen([0, -4, 1, -2]), false);
    assert.equal(seen([0, .7, .1, .9]), false); // inside OpenGL's [-w,0) interval
    assert.equal(seen([0, .8, .5, 1]), true);
    assert.equal(seen([0, 11, 2, 13]), true);
    assert.equal(seen([0, 11.1, 2, 13]), false);
    assert.equal(seen([-9, 3, -7, 6]), false);
    assert.equal(seen([7, 3, 9, 6]), false);
    assert.equal(seen([6, 3, 9, 6]), true);
    assert.equal(seen([0, 1, .2, 1.2], .5), false);
    assert.equal(seen([0, 1, .2, 1.2], 10), true);
});

test("camera rotation recomputes merged index ranges shared by drawing and picking", () => {
    const city = new BuildingDrawRanges();
    for (const bounds of [[5, 0, 6, 1], [0, 5, 1, 6], [0, 7, 1, 8], [7, 0, 8, 1]]) {
        batch(city, bounds);
    }
    city.update(north);
    assert.deepEqual(draws(city), [[384, 768]]);
    assert.deepEqual(draws(city), [[384, 768]]);
    city.update(east);
    assert.deepEqual(draws(city), [[0, 384], [1152, 384]]);
});

test("empty, newly streamed and unbounded parts preserve index offsets", () => {
    const city = new BuildingDrawRanges();
    city.add(null, 0, 0);
    city.update(north);
    assert.deepEqual(draws(city), []);
    city.add([3, -4, 4, -3], 5, 18);
    city.update(north);
    assert.deepEqual(draws(city), []);
    city.add(null, undefined, 9);
    city.add([1, 2, NaN, 5], 5, 3);
    city.add([1, 5, 2, 6], 5, 24);
    assert.deepEqual(draws(city), [[0, 54]]);
    city.update(north);
    assert.deepEqual(draws(city), [[18, 36]]);
});

test("fragmented submissions remain bounded and never drop a visible part", () => {
    const city = new BuildingDrawRanges();
    for (let i = 0; i < 500; i++) {
        city.add(null, 1, 3);
        city.add([0, -6, 1, -5], 3, 6);
    }
    city.update(north);
    const ranges = draws(city);
    assert.ok(ranges.length <= 384);
    for (let i = 0; i < 500; i++) {
        assert.ok(ranges.some(([start, count]) => start <= i * 9 && start + count >= i * 9 + 3));
    }
});
