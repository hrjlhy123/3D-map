import { createPavingMaterial } from "./paving-material.js";

// Keep the meshing border outside the 62 m shader fade, including half a
// snap step. Rotation and changes of relief quality don't require remeshing.
const HALF = 72, SNAP = 16, MARGIN = 8;
// Read beyond the visible patch so entire rows inform the same street line
// as the camera moves. Only the central patch needs GPU buffers.
const CONTEXT = 56;

export function createPavement(device, module, format, globalLayout, shadowLayout, eyeBuffer, index, invalidate) {
    const layout = device.createBindGroupLayout({
        entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
            { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        ],
    });
    const blend = { srcFactor: "one", dstFactor: "one-minus-src-alpha" };
    const pipeline = device.createRenderPipeline({
        label: "Raised setback paving",
        layout: device.createPipelineLayout({ bindGroupLayouts: [globalLayout, shadowLayout, layout] }),
        vertex: {
            module, entryPoint: "pavingVertex",
            buffers: [{
                arrayStride: 28,
                attributes: [
                    { shaderLocation: 0, offset: 0, format: "float32x3" },
                    { shaderLocation: 1, offset: 12, format: "float32x3" },
                    { shaderLocation: 2, offset: 24, format: "float32" },
                ],
            }],
        },
        fragment: { module, entryPoint: "pavingColor", targets: [{ format, blend: { color: blend, alpha: blend } }] },
        depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
    });
    const { texture, grainTexture, sampler } = createPavingMaterial(device);
    const group = device.createBindGroup({
        layout, entries: [
            { binding: 0, resource: texture.createView() },
            { binding: 1, resource: sampler },
            { binding: 2, resource: { buffer: eyeBuffer } },
            { binding: 3, resource: grainTexture.createView() },
        ],
    });

    let vertexBuffer, indexBuffer, count = 0;
    let worker, local = false, current, pending, queued;
    function upload(buffer, data, usage) {
        if (!buffer || buffer.size < data.byteLength) {
            buffer?.destroy();
            buffer = device.createBuffer({
                size: 2 ** Math.ceil(Math.log2(data.byteLength)),
                usage: usage | GPUBufferUsage.COPY_DST,
            });
        }
        device.queue.writeBuffer(buffer, 0, data);
        return buffer;
    }

    function receive({ vertices, indices }) {
        // Ignore an obsolete camera patch. New buildings can still be
        // streaming into this one, in which case show the partial result.
        if (current && pending.x === current.x && pending.y === current.y) {
            count = indices.length;
            if (count) {
                vertexBuffer = upload(vertexBuffer, vertices, GPUBufferUsage.VERTEX);
                indexBuffer = upload(indexBuffer, indices, GPUBufferUsage.INDEX);
            }
            invalidate();
        }
        pending = null;
        pump();
    }

    function fallback() {
        worker?.terminate();
        worker = null;
        local = true;
        queued ??= pending;
        pending = null;
        pump();
    }

    // Coalesce rapid pans and streaming updates into one waiting job.
    function pump() {
        if (pending || !queued) return;
        pending = queued;
        queued = null;
        const { edges, x, y } = pending;
        const args = [edges, x - HALF, y - HALF, x + HALF, y + HALF, 3, CONTEXT];
        if (local) {
            import("./setback-mesh.js").then(({ buildSetbackMesh }) => receive(buildSetbackMesh(...args)));
            return;
        }
        if (!worker) {
            try {
                worker = new Worker(new URL("./pavement-worker.js", import.meta.url), { type: "module" });
                worker.onmessage = event => receive(event.data);
                worker.onerror = fallback;
            } catch { fallback(); return; }
        }
        worker.postMessage(args);
    }

    return {
        update(eye) {
            if (eye[2] >= 96) {
                if (!current) return;
                current = queued = null;
                count = 0;
                vertexBuffer?.destroy();
                indexBuffer?.destroy();
                vertexBuffer = indexBuffer = null;
                return;
            }
            const x = Math.round(eye[0] / SNAP) * SNAP;
            const y = Math.round(eye[1] / SNAP) * SNAP;
            const moved = !current || x !== current.x || y !== current.y;
            if (!moved && current.revision === index.revision) return;
            const r = HALF + CONTEXT + MARGIN;
            const edges = index.groundEdges(x - r, y - r, x + r, y + r);
            // The index is append-only. A new span outside this region
            // increments its revision without changing our local mesh.
            const rebuild = moved || edges.length !== current.length;
            current = { x, y, revision: index.revision, length: edges.length };
            if (rebuild) {
                queued = { x, y, edges };
                pump();
            }
        },
        draw(pass) {
            if (!count) return;
            pass.setPipeline(pipeline);
            pass.setBindGroup(2, group);
            pass.setVertexBuffer(0, vertexBuffer);
            pass.setIndexBuffer(indexBuffer, "uint32");
            pass.drawIndexed(count);
        },
    };
}
