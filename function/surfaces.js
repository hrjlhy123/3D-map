// Share the existing vertex ID stream. The lower 27 bits are the pick ID,
// the upper five select one wall material per OSM building or footprint.
export function surfaceId(id, seed) {
    return (id | (seed & 0xf8000000)) >>> 0;
}

// The otherwise zero Z normal of a vertical wall stores its running length
// until the ring closes. Fit whole repeats around the perimeter and offset
// by two so the vertex shader can distinguish walls from +/-Z caps.
export function fitWallRing(vertices, start, perimeter) {
    if (perimeter <= 0) return;
    const repeats = Math.max(1, Math.round(perimeter / 2.4));
    const scale = repeats / perimeter;
    for (let i = start + 5; i < vertices.length; i += 6) {
        vertices[i] = 2 + vertices[i] * scale;
    }
}

export async function loadSurfaceMaps() {
    try {
        return await new Promise((resolve, reject) => {
            const worker = new Worker(new URL("./surface-worker.js", import.meta.url), { type: "module" });
            worker.onmessage = e => resolve(e.data);
            worker.onerror = e => {
                e.preventDefault();
                worker.terminate();
                reject(new Error(e.message));
            };
        });
    } catch (error) {
        console.warn("Surface worker unavailable, generating locally", error);
        const { generateSurfaceMaps } = await import("./surface-maps.js");
        return generateSurfaceMaps();
    }
}

// Generate directly into the final texture. Single-mip views keep the
// sampled subresource disjoint from the render attachment in each pass.
function bakeWallDetail(device, pipeline, sampler, fallback) {
    const mipLevelCount = 9;
    const texture = device.createTexture({
        label: "Close wall grain and pores", size: [4096, 4096],
        format: "r8unorm", mipLevelCount,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    const views = Array.from({ length: mipLevelCount }, (_, baseMipLevel) =>
        texture.createView({ baseMipLevel, mipLevelCount: 1 }));
    const encoder = device.createCommandEncoder();
    function draw(view, input, phase) {
        const group = device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: input }, { binding: 1, resource: sampler }],
        });
        const pass = encoder.beginRenderPass({
            colorAttachments: [{ view, loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" }],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.draw(3, 1, 0, phase);
        pass.end();
    }
    draw(views[4], fallback, 0);
    draw(views[0], views[4], 1);
    for (let i = 1; i < views.length; i++) draw(views[i], views[i - 1], 2);
    device.queue.submit([encoder.finish()]);
    return texture;
}

export function createSurfaces(device, levels, detailShader) {
    const layout = device.createBindGroupLayout({
        entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "2d-array" } },
            { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        ],
    });
    const params = new Float32Array(4);
    const buffer = device.createBuffer({
        label: "Surface eye and quality", size: params.byteLength,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const sampler = device.createSampler({
        addressModeU: "repeat", addressModeV: "repeat",
        minFilter: "linear", magFilter: "linear", mipmapFilter: "linear",
    });
    function upload(label, levels, layers) {
        const size = 1 << (levels.length - 1);
        const texture = device.createTexture({
            label, size: [size, size, layers], format: "rgba8unorm",
            mipLevelCount: levels.length,
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        levels.forEach((data, mipLevel) => {
            const width = size >> mipLevel;
            device.queue.writeTexture({ texture, mipLevel }, data,
                { bytesPerRow: width * 4, rowsPerImage: width }, [width, width, layers]);
        });
        return texture;
    }
    const wallMaps = upload("Wall depth, tone and normal", levels, 32);
    const wallView = wallMaps.createView();
    // Reuse a 1x1 subresource while the close-range field is unallocated.
    const fallback = wallMaps.createView({
        dimension: "2d", baseArrayLayer: 0, arrayLayerCount: 1,
        baseMipLevel: levels.length - 1, mipLevelCount: 1,
    });
    const pipeline = device.createRenderPipeline({
        label: "Bake close wall detail", layout: "auto",
        vertex: { module: detailShader, entryPoint: "detailVertex" },
        fragment: { module: detailShader, entryPoint: "detailColor", targets: [{ format: "r8unorm" }] },
    });
    const groupFor = view => device.createBindGroup({
        layout,
        entries: [
            { binding: 0, resource: { buffer } },
            { binding: 1, resource: sampler },
            { binding: 2, resource: wallView },
            { binding: 3, resource: view },
        ],
    });
    const basicGroup = groupFor(fallback);
    let detail = null, bindGroup = basicGroup;
    return {
        layout,
        eyeBuffer: buffer,
        get bindGroup() { return bindGroup; },
        update(eye, quality) {
            // Start before any wall can use the detail and keep a generous
            // altitude margin so a zoom gesture cannot churn the allocation.
            if (!detail && quality >= 2 && eye[2] < 100) {
                detail = bakeWallDetail(device, pipeline, sampler, fallback);
                bindGroup = groupFor(detail.createView());
            } else if (detail && (quality < 2 || eye[2] >= 145)) {
                bindGroup = basicGroup;
                detail.destroy();
                detail = null;
            }
            params.set(eye);
            params[3] = quality;
            device.queue.writeBuffer(buffer, 0, params);
        },
    };
}
