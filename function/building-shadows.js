// The light shader selects its filter size using the depth map resolution.
// The disabled tier keeps a valid binding without allocating a full map.
const SHADOW_LEVELS = [
    { size: 1, halfExtent: 160, snap: 32, limit: 0 },
    { size: 192, halfExtent: 160, snap: 32, limit: 640 },
    { size: 320, halfExtent: 240, snap: 48, limit: 1792 },
    { size: 512, halfExtent: 320, snap: 64, limit: 4096 },
];
const LIGHT_SHEAR_X = .7 / .85;
const LIGHT_SHEAR_Y = .55 / .85;
const RECORD = 5;
const STREAM_INTERVAL = 200;

// A part needs just its footprint bounds and height, in local metres.
export class ShadowCasters {
    data = new Float32Array(4096 * RECORD);
    used = 0;

    add(bounds, height) {
        const [minX, minY, maxX, maxY] = bounds;
        if (!(maxX > minX && maxY > minY && height > 0)) return;
        if (this.used === this.data.length) {
            const larger = new Float32Array(this.used * 2);
            larger.set(this.data);
            this.data = larger;
        }
        // Inset the box so its corners are less likely to shade the
        // building's own recessed or angled facades.
        const insetX = Math.min(1.4, (maxX - minX) * .07);
        const insetY = Math.min(1.4, (maxY - minY) * .07);
        const i = this.used;
        this.data[i] = minX + insetX;
        this.data[i + 1] = minY + insetY;
        this.data[i + 2] = maxX - insetX;
        this.data[i + 3] = maxY - insetY;
        this.data[i + 4] = height;
        this.used += RECORD;
    }

    // Only scan new records during streaming unless the patch has moved.
    collect(x, y, start, local, { halfExtent, limit } = SHADOW_LEVELS[3]) {
        const minX = x - halfExtent, maxX = x + halfExtent;
        const minY = y - halfExtent, maxY = y + halfExtent;
        const data = this.data;
        const before = local.length;
        for (let i = start; i < this.used; i += RECORD) {
            if (data[i] > maxX || data[i + 1] > maxY ||
                data[i + 2] + data[i + 4] * LIGHT_SHEAR_X < minX ||
                data[i + 3] + data[i + 4] * LIGHT_SHEAR_Y < minY) continue;
            local.push(i);
        }
        if (before === local.length) return false;
        if (local.length > limit) {
            const distance2 = i => {
                const dx = data[i] + data[i + 2] + data[i + 4] * LIGHT_SHEAR_X - 2 * x;
                const dy = data[i + 1] + data[i + 3] + data[i + 4] * LIGHT_SHEAR_Y - 2 * y;
                return dx * dx + dy * dy;
            };
            local.sort((a, b) => distance2(a) - distance2(b));
            local.length = limit;
        }
        return true;
    }
}

export function createShadowLayout(device) {
    return device.createBindGroupLayout({
        entries: [
            { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "comparison" } },
        ],
    });
}

export function createBuildingShadows(device, module, colorLayout, shadowLayout, format, casters) {
    const params = new Float32Array([0, 0, SHADOW_LEVELS[3].halfExtent, 0]);
    const buffer = device.createBuffer({
        label: "Building shadow region",
        size: params.byteLength,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const sampler = device.createSampler({
        compare: "less-equal",
        minFilter: "linear",
        magFilter: "linear",
    });
    const local = [];
    const staging = new Float32Array(SHADOW_LEVELS[3].limit * RECORD);
    const proxies = device.createBuffer({
        label: "Local building shadow proxies",
        size: staging.byteLength,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    const castersPipeline = device.createRenderPipeline({
        layout: "auto",
        vertex: {
            module, entryPoint: "shadowVertex",
            buffers: [{
                stepMode: "instance",
                arrayStride: RECORD * 4,
                attributes: [
                    { shaderLocation: 0, offset: 0, format: "float32x4" },
                    { shaderLocation: 1, offset: 16, format: "float32" },
                ],
            }],
        },
        depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less" },
    });
    const castersGroup = device.createBindGroup({
        layout: castersPipeline.getBindGroupLayout(1),
        entries: [{ binding: 0, resource: { buffer } }],
    });
    const premultiplied = { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" };
    const groundPipeline = device.createRenderPipeline({
        layout: colorLayout,
        vertex: { module, entryPoint: "shadowGroundVertex" },
        fragment: {
            module, entryPoint: "shadowGroundColor",
            targets: [{ format, blend: { color: premultiplied, alpha: premultiplied } }],
        },
        depthStencil: { format: "depth24plus", depthWriteEnabled: false, depthCompare: "less" },
    });
    let renderedX, renderedY, scanned = 0, lastUpdate = -Infinity;
    let requested = SHADOW_LEVELS[3], active;
    let shadowMap, mapView, bindGroup;

    // Change targets between frames. Multiple quality changes before the
    // next draw only allocate one replacement and never replay a stale patch.
    function replaceTarget() {
        const { size } = requested;
        const next = device.createTexture({
            label: "Cached building shadow map",
            size: [size, size],
            format: "depth32float",
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        });
        const nextView = next.createView();
        bindGroup = device.createBindGroup({
            layout: shadowLayout,
            entries: [
                { binding: 0, resource: { buffer } },
                { binding: 1, resource: nextView },
                { binding: 2, resource: sampler },
            ],
        });
        shadowMap?.destroy();
        shadowMap = next;
        mapView = nextView;
        active = requested;
        renderedX = renderedY = undefined;
        scanned = local.length = 0;
        lastUpdate = -Infinity;
    }

    device.queue.writeBuffer(buffer, 0, params);
    return {
        get bindGroup() { return bindGroup; },
        setQuality(level) {
            requested = SHADOW_LEVELS[level] ?? SHADOW_LEVELS[3];
        },
        needsRefresh(now, streamDone) {
            return requested !== active || (params[3] > 0 && scanned !== casters.used &&
                (streamDone || now - lastUpdate >= STREAM_INTERVAL));
        },
        prepare(encoder, eye, view, now, streamDone) {
            if (requested !== active) replaceTarget();
            const { halfExtent, snap, limit } = active;
            const t = Math.min(1, Math.max(0, (eye[2] - 130) / 150));
            const strength = limit && casters.used ? 1 - t * t * (3 - 2 * t) : 0;
            if (strength <= 0) {
                if (params[3] !== 0) {
                    params[3] = 0;
                    device.queue.writeBuffer(buffer, 0, params);
                }
                return;
            }
            const x = Math.round((eye[0] - view[2] * 65) / snap) * snap;
            const y = Math.round((eye[1] - view[6] * 65) / snap) * snap;
            if (params[0] !== x || params[1] !== y || params[2] !== halfExtent ||
                params[3] !== Math.fround(strength)) {
                params.set([x, y, halfExtent, strength]);
                device.queue.writeBuffer(buffer, 0, params);
            }
            const moved = x !== renderedX || y !== renderedY;
            if (moved) {
                local.length = 0;
                scanned = 0;
            } else if (scanned === casters.used || (!streamDone && now - lastUpdate < STREAM_INTERVAL)) {
                return;
            }
            const added = casters.collect(x, y, scanned, local, active);
            scanned = casters.used;
            lastUpdate = now;
            if (!moved && !added) return;
            renderedX = x;
            renderedY = y;
            let count = 0;
            for (const offset of local) {
                for (let j = 0; j < RECORD; j++) staging[count++] = casters.data[offset + j];
            }
            if (count) device.queue.writeBuffer(proxies, 0, staging, 0, count);
            // Clear even an empty patch on a move, to drop the previous area's shadows.
            const pass = encoder.beginRenderPass({
                colorAttachments: [],
                depthStencilAttachment: {
                    view: mapView, depthLoadOp: "clear", depthClearValue: 1, depthStoreOp: "store",
                },
            });
            if (local.length) {
                pass.setPipeline(castersPipeline);
                pass.setBindGroup(1, castersGroup);
                pass.setVertexBuffer(0, proxies);
                pass.draw(18, local.length);
            }
            pass.end();
        },
        drawGround(pass) {
            if (params[3] <= 0) return;
            pass.setPipeline(groundPipeline);
            pass.draw(6);
        },
    };
}
