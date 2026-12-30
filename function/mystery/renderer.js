import { mat4, vec3 } from "../../node_modules/gl-matrix/esm/index.js";
import { createGpuTimings } from "./gpu-timings.js";
import { createNearSunCascade } from "./shadow-cascades.js";
import { createTemporalAA } from "./temporal-aa.js";
import { createMysterySkyTexture } from "./sky-hdr.js";

const shaderText = async name => {
    const response = await fetch(new URL(name, import.meta.url));
    if (!response.ok) throw new Error(`Unable to load ${name} (${response.status}).`);
    return response.text();
};

const vertexLayout = {
    arrayStride: 48,
    attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x3" },
        { shaderLocation: 1, offset: 12, format: "float32x3" },
        { shaderLocation: 2, offset: 24, format: "float32x2" },
        { shaderLocation: 3, offset: 32, format: "float32x4" },
    ],
};

const shadowSize = 1024;
const nearShadowSize = 2048;
const shadowFormat = "depth16unorm";
const probeSize = 192;
const skyIblSize = 128;
const iblLevels = 6;
const hdrFormat = "rgba16float";
const contactSize = 512;
const contactRadius = 83;
const probeFaces = [
    [[1, 0, 0], [0, 1, 0]], [[-1, 0, 0], [0, 1, 0]],
    [[0, 1, 0], [0, 0, -1]], [[0, -1, 0], [0, 0, 1]],
    [[0, 0, 1], [0, 1, 0]], [[0, 0, -1], [0, 1, 0]],
];
const sun = vec3.normalize(vec3.create(), [0.61, -0.56, 0.55]);
const sunAngularRadius = 0.00465;
const qualityPixels = [510_000, 790_000, 1_440_000];

export async function createMysteryRenderer(canvas) {
    if (!navigator.gpu) throw new Error("WebGPU is required by Mystery.");
    const context = canvas.getContext("webgpu");
    const adapter = await navigator.gpu.requestAdapter();
    if (!context || !adapter) throw new Error("No WebGPU adapter is available.");
    const device = adapter.features.has("timestamp-query")
        ? await adapter.requestDevice({ requiredFeatures: ["timestamp-query"] }).catch(() => adapter.requestDevice())
        : await adapter.requestDevice();
    try {
        return await createRenderer(canvas, device, context);
    } catch (error) {
        context.unconfigure();
        device.destroy();
        throw error;
    }
}

async function createRenderer(canvas, device, context) {
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: "opaque" });
    const timings = createGpuTimings(device);

    const [sky, iblShader, temporalShader, ...sources] = await Promise.all([
        createMysterySkyTexture(device),
        ...["ibl.wgsl", "temporal.wgsl", "scene.wgsl", "lighting.wgsl", "shadows.wgsl", "clearcoat.wgsl", "environment.wgsl", "materials.wgsl", "post.wgsl",
            "screen.wgsl", "ssgi.wgsl", "ssr.wgsl"].map(shaderText),
    ]);
    const module = device.createShaderModule({ label: "Mystery streets and sky", code: sources.join("\n") });
    const errors = (await module.getCompilationInfo()).messages.filter(message => message.type === "error");
    if (errors.length) throw new Error(errors.map(error => `line ${error.lineNum}: ${error.message}`).join("\n"));

    const sceneLayout = device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
    ] });
    const shadowsLayout = device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "comparison" } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
    ] });
    const environmentLayout = device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "cube" } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "cube" } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "cube" } },
    ] });
    const screenDepth = { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } };
    const screenHdr = { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} };
    const ssaoLayout = device.createBindGroupLayout({ entries: [screenDepth] });
    const traceLayout = device.createBindGroupLayout({ entries: [screenDepth, screenHdr] });
    const compositeLayout = device.createBindGroupLayout({ entries: [
        screenDepth, screenHdr,
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: {} },
    ] });
    const emptyLayout = device.createBindGroupLayout({ entries: [] });
    const emptyBind = device.createBindGroup({ layout: emptyLayout, entries: [] });
    const skyLayout = device.createBindGroupLayout({ entries: [
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
    ] });
    const skyBind = device.createBindGroup({ layout: skyLayout, entries: [
        { binding: 5, resource: sky.view }, { binding: 6, resource: sky.sampler },
    ] });
    const sceneOnly = device.createPipelineLayout({ bindGroupLayouts: [sceneLayout] });
    const sceneSky = device.createPipelineLayout({ bindGroupLayouts: [sceneLayout, emptyLayout, skyLayout] });
    const depthState = { format: "depth24plus", depthWriteEnabled: true, depthCompare: "less" };
    const postPipeline = (entryPoint, targetFormat, layout, environment = emptyLayout) => device.createRenderPipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [sceneLayout, emptyLayout, environment, layout] }),
        vertex: { module, entryPoint: "postVS" },
        fragment: { module, entryPoint, targets: [{ format: targetFormat }] },
    });
    const [scenePipeline, skyPipeline, shadowPipeline, nearShadowPipeline, probePipeline, probeSkyPipeline, contactPipeline,
        skyIblPipeline, ssaoPipeline, ssgiPipeline, ssrPipeline, presentPipeline, presentCompactPipeline, temporalCompositePipeline, iblFilter, temporalAA] = await Promise.all([
        device.createRenderPipelineAsync({
            layout: device.createPipelineLayout({ bindGroupLayouts: [sceneLayout, shadowsLayout, environmentLayout] }),
            vertex: { module, entryPoint: "sceneVS", buffers: [vertexLayout] },
            fragment: { module, entryPoint: "sceneFS", targets: [{ format: hdrFormat }] },
            primitive: { cullMode: "back" },
            depthStencil: depthState,
        }),
        device.createRenderPipelineAsync({
            layout: sceneSky,
            vertex: { module, entryPoint: "skyVS" },
            fragment: { module, entryPoint: "skyFS", targets: [{ format: hdrFormat }] },
            depthStencil: { ...depthState, depthWriteEnabled: false, depthCompare: "less-equal" },
        }),
        device.createRenderPipelineAsync({
            layout: sceneOnly,
            vertex: { module, entryPoint: "shadowVS", buffers: [vertexLayout] },
            depthStencil: { ...depthState, format: shadowFormat, depthBias: 1, depthBiasSlopeScale: 0.85 },
        }),
        device.createRenderPipelineAsync({
            layout: sceneOnly,
            vertex: { module, entryPoint: "nearShadowVS", buffers: [vertexLayout] },
            fragment: { module, entryPoint: "foliageShadowFS", targets: [] },
            depthStencil: { ...depthState, format: shadowFormat, depthBias: 1, depthBiasSlopeScale: 0.60 },
        }),
        device.createRenderPipelineAsync({
            layout: device.createPipelineLayout({ bindGroupLayouts: [sceneLayout, shadowsLayout, skyLayout] }),
            vertex: { module, entryPoint: "sceneVS", buffers: [vertexLayout] },
            fragment: { module, entryPoint: "probeFS", targets: [{ format: hdrFormat }] },
            primitive: { cullMode: "back", frontFace: "cw" },
            depthStencil: depthState,
        }),
        device.createRenderPipelineAsync({
            layout: sceneSky,
            vertex: { module, entryPoint: "skyVS" },
            fragment: { module, entryPoint: "probeSkyFS", targets: [{ format: hdrFormat }] },
            depthStencil: { ...depthState, depthWriteEnabled: false, depthCompare: "less-equal" },
        }),
        device.createRenderPipelineAsync({
            layout: sceneOnly,
            vertex: { module, entryPoint: "contactVS", buffers: [vertexLayout] },
            fragment: { module, entryPoint: "contactFS", targets: [{
                format: "r8unorm",
                blend: {
                    color: { operation: "max", srcFactor: "one", dstFactor: "one" },
                    alpha: { operation: "max", srcFactor: "one", dstFactor: "one" },
                },
            }] },
        }),
        device.createRenderPipelineAsync({
            layout: sceneSky,
            vertex: { module, entryPoint: "skyVS" },
            fragment: { module, entryPoint: "skyIblFS", targets: [{ format: hdrFormat }] },
        }),
        postPipeline("ssaoFS", "r8unorm", ssaoLayout),
        postPipeline("ssgiFS", hdrFormat, traceLayout, environmentLayout),
        postPipeline("ssrFS", hdrFormat, traceLayout, environmentLayout),
        postPipeline("presentFS", format, compositeLayout, environmentLayout),
        postPipeline("presentCompactFS", format, compositeLayout),
        format === "rgba8unorm" ? null : postPipeline("presentFS", "rgba8unorm", compositeLayout, environmentLayout),
        device.createComputePipelineAsync({
            layout: "auto",
            compute: { module: device.createShaderModule({ label: "Mystery IBL prefilter", code: iblShader }), entryPoint: "prefilter" },
        }),
        createTemporalAA(device, format, temporalShader),
    ]);

    const floats = new Float32Array(96);
    const uniform = device.createBuffer({ size: floats.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const sceneBind = device.createBindGroup({ layout: sceneLayout, entries: [{ binding: 0, resource: { buffer: uniform } }] });
    const shadowTarget = size => device.createTexture({
        size: [size, size], format: shadowFormat,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    }).createView();
    const shadowView = shadowTarget(shadowSize);
    const nearShadowView = shadowTarget(nearShadowSize);
    const shadowBind = device.createBindGroup({ layout: shadowsLayout, entries: [
        { binding: 0, resource: shadowView },
        { binding: 1, resource: device.createSampler({ compare: "less-equal", minFilter: "linear", magFilter: "linear" }) },
        { binding: 2, resource: nearShadowView },
    ] });
    const captureDepth = device.createTexture({
        size: [probeSize, probeSize], format: "depth24plus", usage: GPUTextureUsage.RENDER_ATTACHMENT,
    }).createView();
    const probeSampler = device.createSampler({ minFilter: "linear", magFilter: "linear", mipmapFilter: "linear" });
    const filterConfig = Array.from({ length: iblLevels - 1 }, (_, i) => {
        const data = new ArrayBuffer(8);
        const mip = i + 1;
        new Float32Array(data)[0] = Math.min(1, mip / (iblLevels - 2));
        new Uint32Array(data)[1] = Number(mip === iblLevels - 1);
        const buffer = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        device.queue.writeBuffer(buffer, 0, data);
        return buffer;
    });
    const captureUniforms = probeFaces.map(() => {
        const buffer = device.createBuffer({ size: floats.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        return { buffer, bind: device.createBindGroup({ layout: sceneLayout, entries: [{ binding: 0, resource: { buffer } }] }) };
    });
    function createCube(size) {
        const cube = device.createTexture({
            size: [size, size, 6], mipLevelCount: iblLevels, format: hdrFormat,
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.STORAGE_BINDING,
        });
        const source = cube.createView({ dimension: "cube", mipLevelCount: 1 });
        return {
            size,
            view: cube.createView({ dimension: "cube" }),
            faces: probeFaces.map((_, face) => cube.createView({
                dimension: "2d", baseArrayLayer: face, arrayLayerCount: 1, mipLevelCount: 1,
            })),
            filters: filterConfig.map((config, index) => device.createBindGroup({
                layout: iblFilter.getBindGroupLayout(0), entries: [
                    { binding: 0, resource: source },
                    { binding: 1, resource: probeSampler },
                    { binding: 2, resource: cube.createView({ dimension: "2d-array", baseMipLevel: index + 1, mipLevelCount: 1 }) },
                    { binding: 3, resource: { buffer: config } },
                ],
            })),
        };
    }
    const skyIbl = createCube(skyIblSize);
    const cubeBytes = size => {
        let texels = 0;
        for (let mip = 0; mip < iblLevels; mip++) texels += (size >> mip) ** 2;
        return texels * 6 * 8;
    };
    const cachedTargetBytes = (cubeBytes(probeSize) + contactSize ** 2) * 2 + probeSize ** 2 * 4 + cubeBytes(skyIblSize) +
        (shadowSize ** 2 + nearShadowSize ** 2) * 2;
    function environmentTargets() {
        const cube = createCube(probeSize);
        const contact = device.createTexture({
            size: [contactSize, contactSize], format: "r8unorm",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
        }).createView();
        return { contact, cube };
    }
    let environment = environmentTargets();
    let staging = environmentTargets();
    for (const [current, previous] of [[environment, staging], [staging, environment]]) {
        current.bind = device.createBindGroup({ layout: environmentLayout, entries: [
            { binding: 0, resource: current.cube.view },
            { binding: 1, resource: probeSampler },
            { binding: 2, resource: current.contact },
            { binding: 3, resource: skyIbl.view },
            { binding: 4, resource: previous.cube.view },
        ] });
    }
    let activeProbe = null;
    let previousProbe = null;
    let blendStart = 0;
    let probeKey = "";
    let nextFace = 0;
    let environmentPending = false;
    const captureProjection = mat4.perspectiveZO(mat4.create(), Math.PI / 2, 1, 0.32, 165);
    // Cubemap sampling uses an X-mirrored face basis relative to our view camera.
    captureProjection[0] *= -1;
    const captureView = mat4.create();
    const captureMatrix = mat4.create();
    const captureInverse = mat4.create();
    const captureFloats = new Float32Array(floats.length);

    let screen;
    let shadowKey = "";
    let nearShadowKey = "";
    const fitNearCascade = createNearSunCascade(sun, nearShadowSize);
    const lightProjection = mat4.create();
    const lightView = mat4.create();
    const lightMatrix = mat4.create();

    function mesh(vertices, indices) {
        if (!vertices.length || !indices.length) return null;
        function upload(data, usage) {
            const buffer = device.createBuffer({ size: data.byteLength, usage, mappedAtCreation: true });
            new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
            buffer.unmap();
            return buffer;
        }
        const vertexBuffer = upload(vertices, GPUBufferUsage.VERTEX);
        try {
            const indexBuffer = upload(indices, GPUBufferUsage.INDEX);
            const indexCount = indices.length;
            return {
                vertexBytes: vertices.byteLength, indexBytes: indices.byteLength,
                draw(pass) {
                    pass.setVertexBuffer(0, vertexBuffer);
                    pass.setIndexBuffer(indexBuffer, "uint32");
                    pass.drawIndexed(indexCount);
                },
                destroy() { vertexBuffer.destroy(); indexBuffer.destroy(); },
            };
        } catch (error) {
            vertexBuffer.destroy();
            throw error;
        }
    }

    const ground = mesh(new Float32Array([
        -40_000, -40_000, -0.032, 0, 0, 1, -40_000, -40_000, 0, 0, 0, 0,
        40_000, -40_000, -0.032, 0, 0, 1, 40_000, -40_000, 0, 0, 0, 0,
        40_000, 40_000, -0.032, 0, 0, 1, 40_000, 40_000, 0, 0, 0, 0,
        -40_000, 40_000, -0.032, 0, 0, 1, -40_000, 40_000, 0, 0, 0, 0,
    ]), new Uint32Array([0, 1, 2, 0, 2, 3]));

    function captureBinding(face, origin, now, quality, shadows, foliage = false) {
        const [direction, up] = probeFaces[face];
        mat4.lookAt(captureView, origin, vec3.add(vec3.create(), origin, direction), up);
        mat4.multiply(captureMatrix, captureProjection, captureView);
        mat4.invert(captureInverse, captureMatrix);
        captureFloats.set(captureMatrix, 0);
        captureFloats.set(captureInverse, 16);
        captureFloats.set(lightMatrix, 32);
        captureFloats.set([origin[0], origin[1], origin[2], now, sun[0], sun[1], sun[2], sunAngularRadius,
            Number(shadows), quality, 0, 0], 48);
        captureFloats[66] = 0;
        captureFloats[70] = Number(foliage);
        captureFloats[91] = Number(sky.ready);
        const { buffer, bind } = captureUniforms[face];
        device.queue.writeBuffer(buffer, 0, captureFloats);
        return bind;
    }

    function prefilterCube(encoder, cube, profile) {
        const pass = encoder.beginComputePass({
            label: "Mystery IBL roughness and diffuse convolution", timestampWrites: profile?.stamp("probes"),
        });
        pass.setPipeline(iblFilter);
        for (const [i, bind] of cube.filters.entries()) {
            const size = Math.ceil((cube.size >> (i + 1)) / 8);
            pass.setBindGroup(0, bind);
            pass.dispatchWorkgroups(size, size, 6);
        }
        pass.end();
    }

    // A shared procedural sky probe supplies IBL even outside the street-capture area.
    const skyEncoder = device.createCommandEncoder();
    for (const [face, view] of skyIbl.faces.entries()) {
        const pass = skyEncoder.beginRenderPass({
            colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }],
        });
        pass.setPipeline(skyIblPipeline);
        pass.setBindGroup(0, captureBinding(face, [0, 0, 1.6], 0, 2, false));
        pass.setBindGroup(1, emptyBind);
        pass.setBindGroup(2, skyBind);
        pass.draw(3);
        pass.end();
    }
    prefilterCube(skyEncoder, skyIbl);
    device.queue.submit([skyEncoder.finish()]);

    function updateEnvironment(encoder, origin, geometry, pieces, quality, now, profile, shadows, foliage) {
        if (nextFace >= probeFaces.length) return false;
        const faceLimit = Math.min(probeFaces.length, nextFace + (quality === 0 ? 1 : 2));
        for (; nextFace < faceLimit; nextFace++) {
            const bind = captureBinding(nextFace, origin, now, quality, shadows, foliage);
            const pass = encoder.beginRenderPass({
                timestampWrites: profile?.stamp("probes"),
                colorAttachments: [{ view: staging.cube.faces[nextFace], loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }],
                depthStencilAttachment: { view: captureDepth, depthLoadOp: "clear", depthClearValue: 1, depthStoreOp: "discard" },
            });
            pass.setPipeline(probePipeline);
            pass.setBindGroup(0, bind);
            pass.setBindGroup(1, shadowBind);
            pass.setBindGroup(2, skyBind);
            geometry.draw(pass);
            for (const piece of pieces) piece.draw(pass);
            ground.draw(pass);
            pass.setPipeline(probeSkyPipeline);
            pass.setBindGroup(0, bind);
            pass.setBindGroup(1, emptyBind);
            pass.draw(3);
            pass.end();
        }
        if (nextFace < probeFaces.length) return false;
        prefilterCube(encoder, staging.cube, profile);
        [environment, staging] = [staging, environment];
        previousProbe = activeProbe;
        blendStart = performance.now();
        activeProbe = origin;
        return true;
    }

    function resize(quality) {
        const cssWidth = canvas.clientWidth;
        const cssHeight = canvas.clientHeight;
        if (!cssWidth || !cssHeight) return false;
        const scale = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(qualityPixels[quality] / (cssWidth * cssHeight)));
        const width = Math.max(1, Math.round(cssWidth * scale));
        const height = Math.max(1, Math.round(cssHeight * scale));
        if (!screen || canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
            screen?.textures.forEach(texture => texture.destroy());
            temporalAA.release();
            const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
            const depth = device.createTexture({ size: [width, height], format: "depth24plus", usage });
            const hdr = device.createTexture({ size: [width, height], format: hdrFormat, usage });
            const aoWidth = Math.ceil(width / 2);
            const aoHeight = Math.ceil(height / 2);
            const ao = device.createTexture({ size: [aoWidth, aoHeight], format: "r8unorm", usage });
            const ssgi = device.createTexture({ size: [aoWidth, aoHeight], format: hdrFormat, usage });
            const ssr = device.createTexture({ size: [aoWidth, aoHeight], format: hdrFormat, usage });
            const textures = [depth, hdr, ao, ssgi, ssr];
            const [depthView, hdrView, aoView, ssgiView, ssrView] = textures.map(texture => texture.createView());
            const depthEntry = { binding: 0, resource: depthView };
            const hdrEntry = { binding: 1, resource: hdrView };
            screen = {
                textures, depthView, hdrView, aoView, ssgiView, ssrView,
                bytes: width * height * 12 + aoWidth * aoHeight * 17,
                aoBind: device.createBindGroup({ layout: ssaoLayout, entries: [depthEntry] }),
                traceBind: device.createBindGroup({ layout: traceLayout, entries: [depthEntry, hdrEntry] }),
                compositeBind: device.createBindGroup({ layout: compositeLayout, entries: [
                    depthEntry, hdrEntry, { binding: 2, resource: aoView },
                    { binding: 3, resource: ssgiView }, { binding: 4, resource: ssrView },
                ] }),
            };
        }
        return true;
    }

    let activeEffects = {};
    function render({ camera, buildings, submitted, pieces, reflectors, reflectionOrigin, now, quality, selectedId, revision, effects = {} }) {
        const { eye, target, viewProjection, inverseViewProjection, zoom } = camera;
        const shadows = quality > 0 || zoom < 220;
        const useSSAO = effects.ssao !== false && quality > 0 && eye[2] < 66;
        const useSSGI = effects.ssgi !== false && quality > 0 && eye[2] < 55;
        const useSSR = effects.ssr !== false && quality > 0 && eye[2] < 61;
        const useIBL = effects.ibl !== false;
        const useScreenEffects = useSSAO || useSSGI || useSSR;
        const useTAA = effects.taa !== false && quality > 0;
        const usePOM = effects.pom !== false && quality > 0;
        const foliage = effects.foliage !== false;
        const effectKey = `${quality}/${useSSAO}/${useSSGI}/${useSSR}/${useIBL}/${foliage}/${effects.pcf}/${effects.aces}/${useTAA}/${usePOM}`;
        activeEffects = { ssao: useSSAO, ssgi: useSSGI, ssr: useSSR, taa: useTAA };
        if (!useTAA && temporalAA.bytes) temporalAA.release();
        const temporal = useTAA && temporalAA.prepare(canvas.width, canvas.height, screen.depthView, camera,
            `${effectKey}/${revision}/${selectedId}`, sky.ready || now === 0);
        const extent = zoom < 65 ? 58 : zoom < 220 ? 135 : zoom < 650 ? 360 : 780;
        const snap = extent / 8;
        const x = Math.round(target[0] / snap) * snap;
        const y = Math.round(target[1] / snap) * snap;
        const key = `${x}:${y}:${extent}:${revision}`;
        const updateFarShadow = shadows && key !== shadowKey;
        if (updateFarShadow) {
            mat4.orthoZO(lightProjection, -extent, extent, -extent, extent, 1, extent * 3.6);
            const distance = extent * 1.8;
            mat4.lookAt(lightView, [x + sun[0] * distance, y + sun[1] * distance, 20 + sun[2] * distance], [x, y, 20], [0, 0, 1]);
            mat4.multiply(lightMatrix, lightProjection, lightView);
        }
        floats.set(temporal ? temporal.projection : viewProjection, 0);
        floats.set(temporal ? temporal.inverse : inverseViewProjection, 16);
        floats.set(lightMatrix, 32);
        const nearEnd = quality > 0 && zoom < 108 && eye[2] < 47 ? (quality > 1 ? 48 : 39) : 0;
        const near = nearEnd ? fitNearCascade(camera, nearEnd) : null;
        const nearKey = near && `${near.key}:${revision}`;
        const updateNearShadow = near && nearKey !== nearShadowKey;
        if (near) floats.set(near.matrix, 72);
        floats.set([nearEnd ? nearEnd - 8 : 0, nearEnd, Number(usePOM), Number(sky.ready)], 88);
        const streetLevel = zoom < 97 && reflectors && reflectionOrigin && (useIBL || !useSSAO);
        const captureKey = `${revision}/${quality}/${shadows}/${foliage}`;
        if (streetLevel && probeKey !== captureKey) {
            probeKey = captureKey;
            nextFace = 0;
            previousProbe = null;
        }
        const captureProgress = streetLevel && nextFace < probeFaces.length ? nextFace : "cached";
        const encoder = device.createCommandEncoder();
        const profileKey = `${effectKey}/${Boolean(updateFarShadow || updateNearShadow)}/${captureProgress}`;
        const profile = timings?.begin(encoder, profileKey);
        function renderCascade(view, pipeline, cx, cy, margin) {
            const shadow = encoder.beginRenderPass({
                timestampWrites: profile?.stamp("shadows"),
                depthStencilAttachment: { view, depthLoadOp: "clear", depthClearValue: 1, depthStoreOp: "store" },
                colorAttachments: [],
            });
            shadow.setPipeline(pipeline);
            shadow.setBindGroup(0, sceneBind);
            for (const building of buildings) {
                const b = building.bounds;
                if (b[0] <= cx + margin && b[1] <= cy + margin && b[2] >= cx - margin && b[3] >= cy - margin) building.draw(shadow);
            }
            for (const piece of pieces) piece.draw(shadow);
            shadow.end();
        }
        // The reflection capture samples the matching far cascade after it has been written.
        if (updateFarShadow) {
            renderCascade(shadowView, shadowPipeline, x, y, extent * 1.45 + 115);
            shadowKey = key;
        }
        if (updateNearShadow) {
            renderCascade(nearShadowView, nearShadowPipeline, near.x, near.y, near.extent * 1.6 + 105);
            nearShadowKey = nearKey;
        }
        if (!streetLevel && !reflectionOrigin) activeProbe = null;
        const probeReady = streetLevel &&
            updateEnvironment(encoder, reflectionOrigin, reflectors, pieces, quality, now, profile, shadows, foliage);
        const blend = previousProbe && streetLevel ? Math.max(0, 1 - (performance.now() - blendStart) / 320) : 0;
        environmentPending = Boolean(streetLevel && (nextFace < probeFaces.length || blend > 0));
        if (activeProbe) floats.set([activeProbe[0], activeProbe[1], activeProbe[2], contactRadius], 60);
        if (blend > 0) floats.set([previousProbe[0], previousProbe[1], previousProbe[2], blend * blend * (3 - 2 * blend)], 92);
        else floats[95] = 0;
        floats.set([eye[0], eye[1], eye[2], now, sun[0], sun[1], sun[2], sunAngularRadius,
            Number(shadows), quality, selectedId, Number(Boolean(streetLevel && activeProbe))], 48);
        floats.set([Number(useSSAO), 0.87, Number(effects.pcf !== false), Number(effects.aces !== false)], 64);
        floats.set([Number(useSSGI), Number(useSSR), Number(foliage), Number(useIBL)], 68);
        device.queue.writeBuffer(uniform, 0, floats);
        if (probeReady) {
            const contact = encoder.beginRenderPass({
                timestampWrites: profile?.stamp("probes"),
                colorAttachments: [{ view: environment.contact, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }],
            });
            contact.setPipeline(contactPipeline);
            contact.setBindGroup(0, sceneBind);
            reflectors.draw(contact);
            for (const piece of pieces) piece.draw(contact);
            contact.end();
        }
        const pass = encoder.beginRenderPass({
            label: "Mystery HDR scene",
            timestampWrites: profile?.stamp("scene"),
            colorAttachments: [{
                view: screen.hdrView, loadOp: "clear", storeOp: "store",
                clearValue: [0.40, 0.50, 0.59, 0],
            }],
            depthStencilAttachment: {
                view: screen.depthView, depthLoadOp: "clear", depthClearValue: 1,
                depthStoreOp: useScreenEffects || useTAA ? "store" : "discard",
            },
        });
        pass.setPipeline(scenePipeline);
        pass.setBindGroup(0, sceneBind);
        pass.setBindGroup(1, shadowBind);
        pass.setBindGroup(2, environment.bind);
        const reach = zoom * 1.25 + 420;
        for (const building of buildings) {
            const b = building.bounds;
            if (b[0] <= target[0] + reach && b[1] <= target[1] + reach &&
                b[2] >= target[0] - reach && b[3] >= target[1] - reach) {
                building.draw(pass);
                if (submitted) for (const id of building.ids) submitted.push(id);
            }
        }
        for (const piece of pieces) piece.draw(pass);
        // Fill only the street pixels left visible by buildings and street furniture.
        ground.draw(pass);
        pass.setPipeline(skyPipeline);
        pass.setBindGroup(0, sceneBind);
        pass.setBindGroup(1, emptyBind);
        pass.setBindGroup(2, skyBind);
        pass.draw(3);
        pass.end();
        if (useSSAO) {
            const ao = encoder.beginRenderPass({
                label: "Mystery half resolution SSAO",
                timestampWrites: profile?.stamp("ssao"),
                colorAttachments: [{ view: screen.aoView, loadOp: "clear", storeOp: "store", clearValue: [1, 0, 0, 0] }],
            });
            ao.setPipeline(ssaoPipeline);
            ao.setBindGroup(0, sceneBind);
            ao.setBindGroup(1, emptyBind);
            ao.setBindGroup(2, emptyBind);
            ao.setBindGroup(3, screen.aoBind);
            ao.draw(3);
            ao.end();
        }
        function traceEffect(name, view, pipeline, environmentBind) {
            const trace = encoder.beginRenderPass({
                label: `Mystery ${name.toUpperCase()}`,
                timestampWrites: profile?.stamp(name),
                colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }],
            });
            trace.setPipeline(pipeline);
            trace.setBindGroup(0, sceneBind);
            trace.setBindGroup(1, emptyBind);
            trace.setBindGroup(2, environmentBind);
            trace.setBindGroup(3, screen.traceBind);
            trace.draw(3);
            trace.end();
        }
        if (useSSGI) traceEffect("ssgi", screen.ssgiView, ssgiPipeline, environment.bind);
        if (useSSR) traceEffect("ssr", screen.ssrView, ssrPipeline, environment.bind);
        const canvasView = context.getCurrentTexture().createView();
        const display = encoder.beginRenderPass({
            label: "Mystery ACES presentation",
            timestampWrites: profile?.stamp("post"),
            colorAttachments: [{ view: temporal ? temporal.compositeView : canvasView, loadOp: "clear", storeOp: "store" }],
        });
        display.setPipeline(temporal ? (temporalCompositePipeline ?? presentPipeline) :
            (useScreenEffects ? presentPipeline : presentCompactPipeline));
        display.setBindGroup(0, sceneBind);
        display.setBindGroup(1, emptyBind);
        display.setBindGroup(2, useScreenEffects || useTAA ? environment.bind : emptyBind);
        display.setBindGroup(3, screen.compositeBind);
        display.draw(3);
        display.end();
        if (temporal) temporalAA.resolve(encoder, canvasView, profile?.stamp("taa"));
        profile?.resolve();
        device.queue.submit([encoder.finish()]);
        profile?.read();
        return device.queue.onSubmittedWorkDone();
    }

    return {
        resize, mesh, render, lost: device.lost,
        get environmentPending() { return environmentPending; },
        get temporalPending() { return temporalAA.pending; },
        get skyAnimating() { return !sky.ready; },
        get skyTextureBytes() { return sky.ready ? sky.bytes : 0; },
        get gpuTimings() { return timings?.latest ?? null; },
        get supportsGpuTimings() { return Boolean(timings); },
        get activeEffects() { return activeEffects; },
        get attachmentBytes() {
            return (screen?.bytes ?? 0) + cachedTargetBytes + temporalAA.bytes;
        },
        destroy() { context.unconfigure(); device.destroy(); },
    };
}
