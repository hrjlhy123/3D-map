import test from "node:test";
import assert from "node:assert/strict";
import { generateSurfaceMaps, mipChain } from "../function/surface-maps.js";
import { surfaceId, createSurfaces, fitWallRing } from "../function/surfaces.js";

test("wall UVs continue across corners and meet at an integral repeat without altering caps", () => {
    const vertices = [0, 1, 2, 0, 0, 1];
    const start = vertices.length;
    let length = 0;
    for (const edge of [4.5, .35, 2.15, 3.8]) {
        for (const u of [length, length + edge, length + edge, length]) {
            vertices.push(0, 0, 0, 1, 0, u);
        }
        length += edge;
    }
    fitWallRing(vertices, start, length);
    assert.equal(vertices[5], 1);
    const u = Float32Array.from(vertices).filter((_, i) => i >= start && i % 6 === 5);
    assert.equal(u[0], 2);
    assert.equal(u[14] - u[0], Math.round(length / 2.4));
    for (let i = 0; i < 16; i += 4) {
        assert.equal(u[i], u[i + 3]);
        assert.equal(u[i + 1], u[i + 2]);
        if (i > 0) assert.equal(u[i], u[i - 2]);
    }
});

test("all 32 wall selections preserve the underlying pick ID", () => {
    for (let layer = 0; layer < 32; layer++) {
        for (const id of [1, 120806, 0x07ffffff]) {
            const packed = surfaceId(id, (layer << 27) | 0x00abcdef);
            assert.equal(packed >>> 27, layer);
            assert.equal(packed & 0x07ffffff, id);
        }
    }
});

test("mips average four RGBA pixels without crossing layers", () => {
    const data = new Uint8Array(32).fill(200);
    for (let i = 0; i < 16; i++) data[i] = i;
    const levels = mipChain({ size: 2, layers: 2, data });
    assert.deepEqual([...levels[1]], [6,7,8,9,200,200,200,200]);
});

test("upload walls once and bake a shared 4K texture only for nearby, higher tiers", () => {
    globalThis.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2 };
    globalThis.GPUBufferUsage = { UNIFORM: 1, COPY_DST: 2 };
    globalThis.GPUTextureUsage = { TEXTURE_BINDING: 1, COPY_DST: 2, RENDER_ATTACHMENT: 4 };
    let bytes = 0, writes = 0, submits = 0;
    const params = [], textures = [], draws = [];
    const device = {
        createBindGroupLayout: o => o, createBindGroup: o => o,
        createBuffer: o => o, createSampler: o => o,
        createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
        createTexture(options) {
            const texture = {
                ...options, destroyed: false,
                createView: (view = {}) => ({ texture, ...view }),
                destroy() { this.destroyed = true; },
            };
            textures.push(texture);
            return texture;
        },
        createCommandEncoder: () => ({
            beginRenderPass({ colorAttachments: [{ view }] }) {
                let source;
                return {
                    setPipeline() {}, end() {},
                    setBindGroup(i, group) { source = group.entries[0].resource; },
                    draw(vertices, instances, first, phase) {
                        assert.equal(vertices, 3);
                        assert.equal(view.mipLevelCount, 1);
                        assert.equal(source.mipLevelCount, 1);
                        if (view.texture === source.texture) assert.notEqual(source.baseMipLevel, view.baseMipLevel);
                        draws.push([phase, view.baseMipLevel]);
                    },
                };
            },
            finish() { return {}; },
        }),
        queue: {
            submit() { submits++; },
            writeTexture({ mipLevel }, data, stride, [w,h,layers]) {
                assert.equal(w, 128 >> mipLevel);
                assert.equal(stride.bytesPerRow, 4 * w);
                assert.equal(stride.rowsPerImage, h);
                assert.equal(data.length, w * h * layers * 4);
                bytes += data.length;
                writes++;
            },
            writeBuffer(buffer, offset, data) { params.push([...data]); },
        },
    };
    const surfaces = createSurfaces(device, generateSurfaceMaps()[1], {});
    const initial = surfaces.bindGroup;
    surfaces.update([0,0,22], 0);
    surfaces.update([7,3,130], 3);
    assert.equal(textures.length, 1);
    assert.equal(submits, 0);
    assert.deepEqual(params, [[0,0,22,0], [7,3,130,3]]);
    surfaces.update([7,3,2], 2);
    assert.equal(textures[1].format, "r8unorm");
    assert.deepEqual(textures[1].size, [4096,4096]);
    assert.equal(textures[1].mipLevelCount, 9);
    assert.equal(surfaces.bindGroup.entries[3].resource.texture, textures[1]);
    assert.deepEqual(draws, [[0,4],[1,0],[2,1],[2,2],[2,3],[2,4],[2,5],[2,6],[2,7],[2,8]]);
    surfaces.update([5,3,5], 3);
    surfaces.update([8,3,130], 3);
    assert.equal(submits, 1);
    assert.equal(textures[1].destroyed, false);
    surfaces.update([8,3,145], 3);
    assert.equal(textures[1].destroyed, true);
    assert.equal(surfaces.bindGroup, initial);
    surfaces.update([8,3,2], 3);
    assert.equal(submits, 2);
    surfaces.update([8,3,2], 1);
    assert.equal(surfaces.bindGroup, initial);
    assert.equal(textures[2].destroyed, true);
    assert.equal(textures[0].destroyed, false);
    assert.equal(writes, 8);
    assert.equal(bytes, 2796160);
});
