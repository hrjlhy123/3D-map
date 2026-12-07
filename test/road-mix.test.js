import test from "node:test";
import assert from "node:assert/strict";
import { createAsphaltLayers } from "../function/asphalt.js";
import { createRoadMixer } from "../function/road-mix.js";

const tiles = createAsphaltLayers();

test("adjacent asphalt chunks match a continuous larger bake in all three slices", () => {
    const pixels = 48;
    const mix = createRoadMixer(tiles, pixels);
    const whole = mix(-2, 2, 4);
    for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 2; col++) {
            const chunk = mix(-2 + col * 2, 2 - row * 2, 2);
            const stride = pixels * 2 * 4;
            for (let i = 0; i < chunk.length; i++) {
                for (let y = 0; y < pixels * 2; y++) {
                    const start = ((row * pixels * 2 + y) * 2 + col) * stride;
                    assert.deepEqual(chunk[i].subarray(y * stride, (y + 1) * stride),
                        whole[i].subarray(start, start + stride));
                }
            }
        }
    }
});

test("the aggregate mask no longer repeats after a metre east or north", () => {
    for (const pixels of [24, 32, 40, 48]) {
        const mix = createRoadMixer(tiles, pixels);
        const [base, stones, peaks] = mix(-103, 69, 4);
        let east = 0, north = 0;
        const stride = pixels * 4;
        for (let y = 0; y < 3 * pixels; y++) {
            for (let x = 0; x < 3 * pixels; x++) {
                const p = (y * stride + x) * 4 + 3;
                assert.equal(base[p], 255);
                assert.ok(stones[p] >= peaks[p]);
                east += Math.abs(stones[p] - stones[p + 4 * pixels]);
                north += Math.abs(stones[p] - stones[p + 4 * pixels * stride]);
            }
        }
        assert.ok(Math.min(east, north) / (9 * pixels * pixels) > 40);
    }
});

test("recycling road buffers and changing the layer budget preserve the base", () => {
    const mix = createRoadMixer(tiles, 40);
    const out = mix(24, -8, 8, 2);
    const first = out[0], second = out[1];
    const previous = first.slice();
    mix(32, -8, 8, 2, out);
    assert.equal(out[0], first);
    assert.equal(out[1], second);
    assert.notDeepEqual(previous, first);
    assert.deepEqual(mix(24, -8, 8, 1, out), [previous]);
});
