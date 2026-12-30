// This optional local benchmark uses the application's actual geometry buffers,
// camera, building ID shader and culling ranges. No map tiles are requested.
import * as THREE from "../node_modules/.cache/package/build/three.module.js";

export async function compareRenderers({ device, resources, ranges, matrix, canvas, contexts }) {
    const { width, height } = canvas;
    const { vertexByteOffset, indexByteOffset, vertexIdByteOffset } = resources.data.rendering;
    const sizes = [vertexByteOffset, indexByteOffset, vertexIdByteOffset];
    const names = ["vertex", "indices", "vertexId"];
    const copies = sizes.map(size => device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
    const encoder = device.createCommandEncoder();
    copies.forEach((buffer, i) => encoder.copyBufferToBuffer(resources.buffer[names[i]], 0, buffer, 0, sizes[i]));
    device.queue.submit([encoder.finish()]);
    await Promise.all(copies.map(buffer => buffer.mapAsync(GPUMapMode.READ)));
    const [vertices, indices, ids] = copies.map(buffer => {
        const data = buffer.getMappedRange().slice(0);
        buffer.unmap();
        buffer.destroy();
        return data;
    });
    const original = new Uint32Array(indices);
    const selected = new Uint32Array(ranges.visibleIndexCount);
    let offset = 0;
    for (let i = 0; i < ranges.drawCount; i++) {
        const first = ranges.ranges[i * 2], count = ranges.ranges[i * 2 + 1];
        selected.set(original.subarray(first, first + count), offset);
        offset += count;
    }
    const stride = Math.ceil(width * 4 / 256) * 256;
    const texture = device.createTexture({ size: [width, height], format: "r32uint",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const depth = device.createTexture({ size: [width, height], format: "depth24plus", usage: GPUTextureUsage.RENDER_ATTACHMENT });
    const output = device.createBuffer({ size: stride * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const native = device.createRenderPipeline({
        layout: resources.pipelineLayout,
        vertex: { module: matrix.shader, entryPoint: "vertexMain",
            buffers: [resources.bufferLayout.vertex.position, resources.bufferLayout.vertex.id_building] },
        fragment: { module: matrix.shader, entryPoint: "fragmentMain", targets: [{ format: "r32uint" }] },
        primitive: { cullMode: "back" },
        depthStencil: { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" },
    });
    const webgpu = async read => {
        const command = device.createCommandEncoder();
        const pass = command.beginRenderPass({
            colorAttachments: [{ view: texture.createView(), loadOp: "clear", clearValue: [0, 0, 0, 0], storeOp: "store" }],
            depthStencilAttachment: { view: depth.createView(), depthLoadOp: "clear", depthClearValue: 1, depthStoreOp: "discard" },
        });
        pass.setPipeline(native);
        pass.setBindGroup(0, resources.bindGroup.global);
        pass.setVertexBuffer(0, resources.buffer.vertex);
        pass.setVertexBuffer(1, resources.buffer.vertexId);
        pass.setIndexBuffer(resources.buffer.indices, "uint32");
        ranges.draw(pass);
        pass.end();
        command.copyTextureToBuffer({ texture }, { buffer: output, bytesPerRow: stride }, read ? [width, height] : [1, 1]);
        device.queue.submit([command.finish()]);
        await device.queue.onSubmittedWorkDone();
        if (!read) {
            await output.mapAsync(GPUMapMode.READ, 0, 4);
            output.unmap();
        }
    };
    const renderer = new THREE.WebGLRenderer({ antialias: false });
    renderer.setSize(width, height, false);
    renderer.setClearColor(0, 0);
    const gl = renderer.getContext();
    const target = new THREE.WebGLRenderTarget(width, height);
    renderer.setRenderTarget(target);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(new Float32Array(vertices), 6), 3, 0));
    geometry.setAttribute("building", new THREE.BufferAttribute(new Uint32Array(ids), 1));
    geometry.setIndex(new THREE.BufferAttribute(selected, 1));
    const material = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3, depthFunc: THREE.LessDepth,
        uniforms: { cameraMatrix: { value: new THREE.Matrix4().fromArray(matrix.viewProjection) } },
        vertexShader: `precision highp float; precision highp int;
            uniform mat4 cameraMatrix;
            in vec3 position; in uint building; flat out uint id;
            void main(){gl_Position = cameraMatrix * vec4(position, 1.);
                gl_Position.z = 2. * gl_Position.z - gl_Position.w;
                id = building & 0x07ffffffu;}`,
        fragmentShader: `precision highp float; precision highp int;
            flat in uint id; out vec4 color;
            void main(){color = vec4(float(id & 255u), float(id >> 8u & 255u),
                float(id >> 16u & 255u), float(id >> 24u)) / 255.;}`,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    const camera = new THREE.Camera();
    const pixel = new Uint8Array(4);
    const webgl = () => {
        renderer.render(scene, camera);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    };
    try {
        await webgpu(true);
        webgl();
        const color = new Uint8Array(width * height * 4);
        renderer.readRenderTargetPixels(target, 0, 0, width, height, color);
        await output.mapAsync(GPUMapMode.READ);
        const gpuIds = new Uint32Array(output.getMappedRange());
        const glIds = new Uint32Array(color.buffer);
        const a = new Set(), b = new Set();
        let differingPixels = 0;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const left = gpuIds[y * stride / 4 + x];
                const right = glIds[(height - 1 - y) * width + x];
                if (left) a.add(contexts.get(left)?.osmId);
                if (right) b.add(contexts.get(right)?.osmId);
                if (left !== right) differingPixels++;
            }
        }
        output.unmap();
        const samples = { webgpu: [], three: [] };
        for (let i = 0; i < 12; i++) {
            for (const key of i % 2 ? ["three", "webgpu"] : ["webgpu", "three"]) {
                const before = performance.now();
                if (key === "webgpu") await webgpu(false);
                else webgl();
                samples[key].push(performance.now() - before);
            }
        }
        return { samples, width, height, indices: selected.length, drawCalls: ranges.drawCount,
            webgpuIds: [...a], threeIds: [...b], differingPixels, threeRevision: THREE.REVISION,
            gl: gl.getParameter(gl.VERSION) };
    } finally {
        texture.destroy();
        depth.destroy();
        output.destroy();
        target.dispose();
        geometry.dispose();
        material.dispose();
        renderer.dispose();
    }
}
