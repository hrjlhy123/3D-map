import test from "node:test";
import assert from "node:assert/strict";
import { createBuildingShadows, ShadowCasters } from "../function/building-shadows.js";

// Capture resource lifetime and draw commands without requiring a GPU in CI.
function fixture() {
    globalThis.GPUBufferUsage = { UNIFORM: 1, VERTEX: 2, COPY_DST: 4 };
    globalThis.GPUTextureUsage = { RENDER_ATTACHMENT: 1, TEXTURE_BINDING: 2 };
    const maps = [], draws = [], ground = [];
    const device = {
        createBuffer: options => options,
        createSampler: options => options,
        createBindGroup: options => options,
        createRenderPipeline: () => ({ getBindGroupLayout: i => i }),
        createTexture({ size }) {
            const map = { size, destroyed: false, createView() { return this; }, destroy() { this.destroyed = true; } };
            maps.push(map);
            return map;
        },
        queue: { writeBuffer() {} },
    };
    const encoder = {
        beginRenderPass({ depthStencilAttachment: { view } }) {
            assert.equal(view.destroyed, false);
            return {
                setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, end() {},
                draw(vertices, count) { draws.push([vertices, count]); },
            };
        },
    };
    const casters = new ShadowCasters();
    const renderer = createBuildingShadows(device, null, null, null, "bgra8unorm", casters);
    function frame(now, done = false) {
        renderer.prepare(encoder, [0, 0, 10], new Float32Array(16), now, done);
        assert.equal(renderer.bindGroup.entries[1].resource, maps.at(-1));
        renderer.drawGround({ setPipeline() {}, draw(n) { ground.push(n); } });
    }
    return { maps, draws, ground, casters, renderer, frame };
}

test("changing shadow quality at a stationary camera replaces the map and rebuilds the local set", () => {
    const { maps, draws, ground, casters, renderer, frame } = fixture();
    for (let i = 0; i < 4200; i++) casters.add([i % 80, 0, i % 80 + 5, 5], 10);
    frame(0);
    renderer.setQuality(2);
    assert.ok(renderer.needsRefresh(1, false));
    frame(1);
    renderer.setQuality(1);
    frame(2);
    renderer.setQuality(0);
    frame(3);
    assert.equal(renderer.needsRefresh(4, true), false);
    assert.equal(ground.length, 3);
    renderer.setQuality(1);
    renderer.setQuality(3);
    frame(5);
    renderer.setQuality(3);
    frame(6);
    assert.deepEqual(maps.map(m => m.size), [[512,512], [320,320], [192,192], [1,1], [512,512]]);
    assert.deepEqual(maps.map(m => m.destroyed), [true, true, true, true, false]);
    assert.deepEqual(draws, [[18,4096], [18,1792], [18,640], [18,4096]]);
});

test("re-enabling during streaming includes new casters, then resumes throttling and flushes once", () => {
    const { draws, casters, renderer, frame } = fixture();
    renderer.setQuality(0);
    frame(0);
    casters.add([0, 0, 10, 10], 10);
    assert.equal(renderer.needsRefresh(1, false), false);
    renderer.setQuality(1);
    frame(2);
    casters.add([5, 5, 15, 15], 8);
    frame(3);
    assert.equal(renderer.needsRefresh(4, false), false);
    assert.ok(renderer.needsRefresh(4, true));
    frame(4, true);
    frame(5, true);
    assert.deepEqual(draws, [[18,1], [18,2]]);
});
