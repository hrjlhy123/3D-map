import test from "node:test";
import assert from "node:assert/strict";
import { FacadeIndex } from "../function/facades.js";
import { groundTransform } from "../function/ground.js";
import { createRoadPatch, roadGrid } from "../function/road-patch.js";
import { createPavement } from "../function/pavement.js";

test("CSS asphalt stays on its world coordinates across patch boundaries", () => {
    const vp = [1.2,0,0,0, 0,.3,0,.95, 0,1.5,0,-.1, -1,-3,0,1];
    const x = 3.4, y = 12.1;
    for (const [left, top] of [[-24, 40], [-16, 48], [-64, 112]]) {
        for (const pixels of [16, 24, 32, 40, 48]) {
            for (const z of [0, .003, .006]) {
                const m = groundTransform(vp, left, top, 900, 600, pixels, z);
                const col = (x - left) * pixels, row = (top - y) * pixels;
                const projected = i => m[i] * col + m[i + 4] * row + m[i + 12];
                const clip = i => vp[i] * x + vp[i + 4] * y + vp[i + 8] * z + vp[i + 12];
                assert.ok(Math.abs(projected(0) / projected(3) - 450 * (1 + clip(0)/clip(3))) < 1e-8);
                assert.ok(Math.abs(projected(1) / projected(3) - 300 * (1 - clip(1)/clip(3))) < 1e-8);
            }
        }
    }
});

test("paving includes short corners, rear walls and split wall ends across index cells", () => {
    const index = new FacadeIndex();
    index.add([0,8], [.75,8], 10, 1, 3);
    index.add([10,12], [0,12], 10, 1, 3);
    index.add([-200,20], [4,20], 10, 1, 3);
    index.add([0,50], [10,50], 10, 1, 3);
    const edges = index.groundEdges(-1, 0, 8, 25);
    assert.equal(edges.length, 12);
    assert.ok(edges.includes(.75));
    assert.ok(edges.includes(12));
    assert.ok(edges.includes(4));
    assert.ok(!edges.includes(50));
    const view = [1,0,0,0, 0,0,-1,0, 0,1,0,0, 0,-2,0,1];
    const walls = index.visible([0,0,2], view, [2,0,0,0,0,4]);
    assert.ok(walls.every(({s,k}) => Math.abs(s[k+2]) >= 1.55));
});

test("WebGPU paving coalesces pans, ignores old results and releases geometry on zoom-out", t => {
    let worker, redraws = 0;
    const jobs = [], draws = [], buffers = [];
    const globals = {
        GPUShaderStage: { FRAGMENT: 2 }, GPUBufferUsage: { INDEX: 1, VERTEX: 2, COPY_DST: 4 },
        GPUTextureUsage: { TEXTURE_BINDING: 1, COPY_DST: 2 },
        Worker: class {
            constructor() { worker = this; }
            postMessage(job) { jobs.push(job); }
        },
    };
    for (const [name, value] of Object.entries(globals)) {
        const before = globalThis[name];
        t.after(() => { if (before === undefined) delete globalThis[name]; else globalThis[name] = before; });
        globalThis[name] = value;
    }
    const noop = () => {};
    const device = {
        createBindGroupLayout: noop, createPipelineLayout: noop, createBindGroup: noop,
        createSampler: noop, createTexture: () => ({ createView: noop }),
        createRenderPipeline: p => assert.equal(p.depthStencil.depthWriteEnabled, true),
        createBuffer({ size }) {
            const b = { size, destroy() { this.destroyed = true; } };
            buffers.push(b);
            return b;
        },
        queue: { writeBuffer: noop, writeTexture: noop },
    };
    const pass = { setPipeline: noop, setBindGroup: noop, setIndexBuffer: noop, setVertexBuffer: noop,
        drawIndexed: n => draws.push(n) };
    const index = new FacadeIndex();
    index.add([0, 0], [40, 0], 10, 1, 1);
    const paving = createPavement(device, {}, "bgra8unorm", {}, {}, {}, index, () => redraws++);
    const finish = () => worker.onmessage({ data: { vertices: new Float32Array(21), indices: new Uint32Array(3) } });
    for (const x of [0, 1, 16, 32]) paving.update([x, 0, 2]);
    assert.equal(jobs.length, 1);
    finish();
    assert.equal(redraws, 0);
    assert.equal(jobs[1][1], 32 - 72);
    finish();
    paving.draw(pass);
    assert.deepEqual(draws, [3]);
    assert.equal(redraws, 1);
    index.add([500, 500], [510, 500], 10, 2, 2);
    paving.update([32, 0, 2]);
    assert.equal(jobs.length, 2);
    paving.update([16, 0, 2]);
    paving.update([16, 0, 110]);
    finish();
    paving.draw(pass);
    assert.equal(redraws, 1);
    assert.equal(buffers.length, 2);
    assert.ok(buffers.every(b => b.destroyed));
    assert.deepEqual(draws, [3]);
});

test("a pan reuses 25 of 30 chunks and a tier change keeps the ground covered during generation", t => {
    const jobs = [], planes = [];
    let worker;
    t.after(() => {
        delete globalThis.Worker;
        delete globalThis.ImageData;
        delete globalThis.document;
    });
    globalThis.Worker = class {
        constructor() { worker = this; }
        postMessage(job) { if (job.key) jobs.push(job); }
    };
    globalThis.ImageData = class {};
    globalThis.document = { createElement: () => ({
        style: {}, children: new Set(),
        append(child) { child.parentNode = this; this.children.add(child); },
        remove() { this.parentNode.children.delete(this); this.parentNode = null; },
        replaceChildren() { this.children.clear(); },
        getContext: () => ({ putImageData() {} }),
    }) };
    const update = createRoadPatch({ append: p => planes.push(p) }, []);
    const draw = (x, tier, height = 2) => update([x, 0, height], tier, () => {});
    function drain() {
        let n = 0;
        while (jobs.length) {
            const { key, count } = jobs.shift();
            worker.onmessage({ data: { key, layers: Array(count) } });
            assert.ok(++n <= 31);
        }
        return n;
    }
    draw(0, 2);
    assert.equal(drain(), 30);
    draw(8, 2);
    assert.equal(drain(), 5);
    draw(8, 0);
    assert.equal(planes[0].children.size, 30);
    assert.equal(drain(), 30);
    assert.deepEqual(planes.map(p => p.children.size), [30,0,0]);
    draw(8, 3);
    draw(8, 2);
    assert.equal(drain(), 31); // One obsolete in-flight result is ignored.
    assert.deepEqual(planes.map(p => p.children.size), [30,30,30]);
    draw(8, 2, 100);
    assert.ok(planes.every(p => !p.children.size));
    assert.equal(new Set(roadGrid([-16,-8,2], 3).chunks.map(c => c.key)).size, 30);
});
