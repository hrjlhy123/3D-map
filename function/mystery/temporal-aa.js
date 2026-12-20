import { mat4, vec3 } from "../../node_modules/gl-matrix/esm/index.js";

const historyFormat = "rgba8unorm";
const jitter = [
    [0.125, -0.375], [-0.125, 0.375], [0.375, 0.125], [-0.375, -0.125],
    [-0.1875, -0.3125], [0.1875, 0.3125], [-0.3125, 0.1875], [0.3125, -0.1875],
];

export async function createTemporalAA(device, canvasFormat, code) {
    const module = device.createShaderModule({ label: "Mystery temporal anti-aliasing", code });
    const pipeline = await device.createRenderPipelineAsync({
        layout: "auto",
        vertex: { module, entryPoint: "temporalVS" },
        fragment: { module, entryPoint: "temporalFS", targets: [{ format: canvasFormat }, { format: historyFormat }] },
    });
    const layout = pipeline.getBindGroupLayout(0);
    const floats = new Float32Array(36);
    const uniform = device.createBuffer({ size: floats.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    const projection = mat4.create();
    const inverse = mat4.create();
    const previousProjection = mat4.create();
    const previousEye = vec3.create();
    const previousDirection = vec3.create();
    const direction = vec3.create();
    let buffers;
    let previousKey;
    let index = 0;
    let phase = 0;
    let historyAge = 0;
    let settledFrames = 0;

    function release() {
        buffers?.textures.forEach(texture => texture.destroy());
        buffers = undefined;
        previousKey = undefined;
        index = phase = historyAge = settledFrames = 0;
    }

    function allocate(width, height, depth) {
        release();
        const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT;
        const textures = ["composite", "history A", "history B"].map(name => device.createTexture({
            label: `Mystery temporal ${name}`, size: [width, height], format: historyFormat, usage,
        }));
        const [current, ...history] = textures.map(texture => texture.createView());
        const binds = history.map(resource => device.createBindGroup({ layout, entries: [
            { binding: 0, resource: { buffer: uniform } }, { binding: 1, resource: current },
            { binding: 2, resource }, { binding: 3, resource: depth }, { binding: 4, resource: sampler },
        ] }));
        buffers = { textures, current, history, binds, depth, bytes: width * height * 12 };
    }

    function prepare(width, height, depth, camera, key, skyStable) {
        if (buffers?.depth !== depth) allocate(width, height, depth);
        const { eye, target, viewProjection, inverseViewProjection, zoom } = camera;
        vec3.normalize(direction, vec3.subtract(direction, target, eye));
        const moved = vec3.distance(previousEye, eye);
        const rotated = 1 - vec3.dot(previousDirection, direction);
        const valid = previousKey === key && moved < Math.max(9, zoom * 0.25) && rotated < 0.13;
        settledFrames = valid && moved < 0.002 && rotated < 0.000001 ? settledFrames + 1 : 0;
        if (!valid) phase = 0;
        floats.set(previousProjection, 0);
        floats.set(inverseViewProjection, 16);
        floats[32] = Number(valid);
        floats[33] = Number(skyStable);
        historyAge = valid ? Math.min(jitter.length, historyAge + 1) : 0;
        floats[34] = historyAge;
        device.queue.writeBuffer(uniform, 0, floats);
        previousKey = key;
        mat4.copy(previousProjection, viewProjection);
        vec3.copy(previousEye, eye);
        vec3.copy(previousDirection, direction);

        // Street-level shading stays on a fixed pixel grid. Gradually restore
        // subpixel sampling as the camera pulls back, then stop when it settles.
        const range = Math.min(1, Math.max(0, (zoom - 65) / 65));
        const strength = range * range * (3 - 2 * range);
        if (!strength || settledFrames >= jitter.length - 1) {
            return { projection: viewProjection, inverse: inverseViewProjection, compositeView: buffers.current };
        }
        const [jx, jy] = jitter[phase++ % jitter.length];
        mat4.copy(projection, viewProjection);
        for (let column = 0; column < 16; column += 4) {
            projection[column] += 2 * jx * strength / width * projection[column + 3];
            projection[column + 1] += 2 * jy * strength / height * projection[column + 3];
        }
        mat4.invert(inverse, projection);
        return { projection, inverse, compositeView: buffers.current };
    }

    function resolve(encoder, canvasView, timestampWrites) {
        const next = index ^ 1;
        const pass = encoder.beginRenderPass({
            label: "Mystery temporal anti-aliasing", timestampWrites,
            colorAttachments: [canvasView, buffers.history[next]].map(view => ({ view, loadOp: "clear", storeOp: "store" })),
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, buffers.binds[index]);
        pass.draw(3);
        pass.end();
        index = next;
    }

    return { prepare, resolve, release,
        get pending() { return Boolean(buffers && settledFrames < jitter.length - 1); },
        get bytes() { return buffers?.bytes ?? 0; },
    };
}
