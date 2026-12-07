import test from "node:test";
import assert from "node:assert/strict";
import { createAdaptiveQuality } from "../function/adaptive-quality.js";

function timeline(level) {
    const quality = createAdaptiveQuality(level);
    let now = 0;
    function run(count, cadence, render) {
        for (let i = 0; i < count; i++) {
            now += cadence;
            assert.equal(quality.sample(now, cadence, render), quality.level);
        }
        return quality.level;
    }
    return { quality, run };
}

test("slow motion reduces one level at a time and the new tier starts cold", () => {
    const { run } = timeline(3);
    assert.equal(run(16, 50), 3);
    assert.equal(run(1, 50), 2);
    assert.equal(run(16, 50), 2);
    assert.equal(run(1, 50), 1);
    assert.equal(run(50, 50), 0);
    assert.equal(run(100, 36), 0);
});

test("High stays selected at sustained 27 fps and the 25 fps boundary", () => {
    const { run } = timeline(3);
    assert.equal(run(300, 1000 / 27), 3);
    assert.equal(run(300, 40), 3);
    assert.equal(run(8, 50), 3);
    assert.equal(run(80, 36), 3);
    assert.equal(run(30, 1000 / 24), 2);
});

test("mixed 60 Hz cadence is judged by average frame cost", () => {
    const { run } = timeline(3);
    for (let i = 0; i < 60; i++) {
        run(3, 1000 / 30);
        run(1, 50);
    }
    assert.equal(run(1, 1000 / 30), 3);
    for (let i = 0; i < 14; i++) {
        run(1, 1000 / 30);
        run(1, 50);
    }
    assert.equal(run(1, 50), 2);
});

test("a measured slow render can override fast callbacks and a single hiccup cannot demote", () => {
    const { run } = timeline();
    assert.equal(run(21, 16), 2);
    assert.equal(run(1, 120), 2);
    assert.equal(run(30, 16), 2);
    assert.equal(run(80, 16, 48), 1);
});

test("recovery needs sustained headroom for at least 4.8 s at 30, 60 and 120 Hz", () => {
    for (const hz of [30, 60, 120]) {
        const { run } = timeline(2);
        assert.equal(run(4 * hz, 1000 / hz), 2);
        assert.equal(run(2 * hz, 1000 / hz), 3);
        assert.equal(run(4 * hz, 1000 / hz), 3);
    }
});

test("repeated failed promotions increase the recovery delay", () => {
    const { run } = timeline(1);
    assert.equal(run(310, 16), 2);
    assert.equal(run(25, 50), 1);
    assert.equal(run(340, 16), 1);
    assert.equal(run(285, 16), 2);
    assert.equal(run(25, 50), 1);
    assert.equal(run(650, 16), 1);
    assert.equal(run(580, 16), 2);
});

test("idle gaps, invalid clocks and explicit resets discard partial windows", () => {
    for (const interrupt of [
        q => q.reset(),
        q => q.sample(4000, 16),
        q => q.sample(20, 40),
        q => q.sample(NaN, 40),
        q => q.sample(820, Infinity),
        q => q.sample(820, 40, -1),
        q => q.sample(820, 0),
        q => q.sample(820, 40, 2000),
    ]) {
        const { quality, run } = timeline(2);
        assert.equal(run(15, 50), 2);
        interrupt(quality);
        assert.equal(run(10, 50), 2);
        assert.equal(run(10, 50), 1);
    }
});

test("sporadic hover redraws cannot accumulate recovery while the map is idle", () => {
    const quality = createAdaptiveQuality(1);
    for (let now = 0; now < 24000; now += 80) quality.sample(now, 16);
    assert.equal(quality.level, 1);
});

test("short navigation gestures contribute active time across brief pauses", () => {
    const quality = createAdaptiveQuality(2);
    let now = 0;
    function drag() {
        for (let i = 0; i < 8; i++) quality.sample(now += 50, 50);
        quality.pause(now += 20);
        now += 900;
    }
    drag();
    drag();
    assert.equal(quality.level, 2);
    drag();
    assert.equal(quality.level, 1);
    drag();
    now += 9000;
    drag();
    drag();
    assert.equal(quality.level, 1);
});
