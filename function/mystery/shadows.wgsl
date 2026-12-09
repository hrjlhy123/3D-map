@group(1) @binding(0) var mysteryShadowDepth: texture_depth_2d;
@group(1) @binding(1) var mysteryShadowSampler: sampler_comparison;
@group(1) @binding(2) var mysteryNearShadow: texture_depth_2d;

fn foliageCoverage(uv: vec2f, style: f32) -> f32 {
    let axis = saturate(uv.y);
    let body = pow(max(0.0, sin(axis * 3.14159265)), 0.82);
    let c = 0.5 - uv.x + 0.048 * sin(axis * 3.14159265) * cos(style * 0.72);
    let serration = 0.013 * (0.5 + 0.5 * sin((axis * 14.0 + 0.2 * style) * 6.2831853));
    return smoothstep(-0.009, 0.009, body * (0.451 - serration) - abs(c));
}

struct ShadowVertex {
    @builtin(position) clip: vec4f,
    @location(0) uv: vec2f,
    @location(1) @interpolate(flat) material: vec3f,
}

@vertex fn nearShadowVS(vertex: Vertex) -> ShadowVertex {
    return ShadowVertex(scene.nearLightProjection * vec4f(vertex.position, 1.0), vertex.uv, vertex.material.xyz);
}

@fragment fn foliageShadowFS(vertex: ShadowVertex) {
    if (vertex.material.x == 7.0 && vertex.material.z > 0.5 && vertex.material.z < 1.5 &&
        foliageCoverage(vertex.uv, vertex.material.y) < 0.5) {
        discard;
    }
}

fn shadowCoordinates(matrix: mat4x4f, point: vec3f) -> vec3f {
    let clip = matrix * vec4f(point, 1.0);
    return clip.xyz / clip.w;
}

fn shadowSample(map: texture_depth_2d, uv: vec2f, depth: f32, gradient: vec2f, delta: vec2f) -> f32 {
    return textureSampleCompareLevel(map, mysteryShadowSampler, uv + delta, depth + dot(gradient, delta));
}

fn cascadeVisibility(map: texture_depth_2d, matrix: mat4x4f, clip: vec3f, normal: vec3f,
                     facing: f32, eyeDistance: f32, near: bool) -> f32 {
    let uv = clip.xy * vec2f(0.5, -0.5) + 0.5;
    let size = vec2f(textureDimensions(map));
    let texel = 1.0 / size;
    let basis = transpose(matrix);
    let depthPerMeter = length(basis[2].xyz);
    let meterPerUv = 2.0 / length(basis[0].xyz);
    let bias = mix(select(0.105, 0.045, near), select(0.041, 0.014, near), smoothstep(0.07, 0.8, facing));
    let depth = clip.z - bias * depthPerMeter;
    let pixel = vec2i(uv * size);
    if (scene.renderOptions.z < 0.5) {
        return select(0.0, 1.0, depth <= textureLoad(map, pixel, 0));
    }

    let fine = near && scene.options.y > 1.5;
    var radius = select(1.15, 1.42, near);
    if (fine) {
        let first = textureLoad(map, pixel, 0);
        let second = textureLoad(map, pixel + vec2i(1, -1), 0);
        let blockerGap = max(0.0, (depth - min(first, second)) / depthPerMeter);
        let penumbra = blockerGap * scene.sun.w / (meterPerUv * texel.x);
        radius = clamp(0.72 + penumbra, 0.78, 4.0);
    }
    let gradient = vec2f(dot(normal, basis[0].xyz), -dot(normal, basis[1].xyz)) *
        (meterPerUv * meterPerUv * depthPerMeter / (2.0 * max(0.16, facing)));
    let step = texel * radius;
    if (!near && (scene.options.y < 0.5 || eyeDistance > 115.0)) {
        let lite = shadowSample(map, uv, depth, gradient, vec2f(0.0, -step.y))
                 + shadowSample(map, uv, depth, gradient, step * vec2f(0.866, 0.5))
                 + shadowSample(map, uv, depth, gradient, step * vec2f(-0.866, 0.5));
        return lite / 3.0;
    }
    let a = step * vec2f(0.68, 0.55);
    let b = step * vec2f(-0.61, 0.71);
    let center = shadowSample(map, uv, depth, gradient, vec2f(0.0));
    let corners = shadowSample(map, uv, depth, gradient, a) + shadowSample(map, uv, depth, gradient, -a)
                + shadowSample(map, uv, depth, gradient, b) + shadowSample(map, uv, depth, gradient, -b);
    if (!fine) { return (center + corners) * 0.2; }
    let side = step * vec2f(1.19, 0.13);
    let vertical = step * vec2f(-0.12, 1.21);
    let outer = shadowSample(map, uv, depth, gradient, side) + shadowSample(map, uv, depth, gradient, -side)
              + shadowSample(map, uv, depth, gradient, vertical) + shadowSample(map, uv, depth, gradient, -vertical);
    return (center * 2.0 + corners + outer * 0.75) / 9.0;
}

fn shadowWeight(clip: vec3f) -> f32 {
    let edge = max(abs(clip.x), abs(clip.y));
    if (clip.z <= 0.0 || clip.z >= 1.0 || edge > 0.974) { return 0.0; }
    return 1.0 - smoothstep(0.80, 0.974, edge);
}

fn mysteryShadowVisibility(world: vec3f, normal: vec3f, eyeDistance: f32) -> f32 {
    let facing = dot(normal, scene.sun.xyz);
    if (scene.options.x < 0.5 || facing <= 0.009) { return 1.0; }
    let point = world + normal * mix(0.030, 0.015, saturate(facing));
    var nearWeight = 0.0;
    var nearValue = 1.0;
    if (scene.cascade.x > 0.0) {
        let cameraDepth = (scene.viewProjection * vec4f(world, 1.0)).w;
        let nearClip = shadowCoordinates(scene.nearLightProjection, point);
        nearWeight = shadowWeight(nearClip) * (1.0 - smoothstep(scene.cascade.x, scene.cascade.y, cameraDepth));
        if (nearWeight > 0.001) {
            nearValue = cascadeVisibility(mysteryNearShadow, scene.nearLightProjection, nearClip, normal, facing, eyeDistance, true);
            if (nearWeight >= 0.999) { return nearValue; }
        }
    }
    let farClip = shadowCoordinates(scene.lightProjection, point);
    let coverage = shadowWeight(farClip);
    var far = 1.0;
    if (coverage > 0.0) {
        far = mix(1.0, cascadeVisibility(mysteryShadowDepth, scene.lightProjection, farClip, normal, facing, eyeDistance, false), coverage);
    }
    return mix(far, nearValue, nearWeight);
}

fn mysteryFoliageBacklight(world: vec3f, normal: vec3f) -> f32 {
    let through = saturate(dot(-normal, scene.sun.xyz));
    if (through <= 0.0 || scene.effectOptions.z < 0.5) { return 0.0; }
    if (scene.options.x < 0.5) { return through; }
    let receiver = world + scene.sun.xyz * 0.073;
    if (scene.cascade.x > 0.0 && (scene.viewProjection * vec4f(world, 1.0)).w < scene.cascade.x) {
        let p = shadowCoordinates(scene.nearLightProjection, receiver);
        if (shadowWeight(p) > 0.9) {
            let uv = p.xy * vec2f(0.5, -0.5) + 0.5;
            return through * textureSampleCompareLevel(mysteryNearShadow, mysteryShadowSampler, uv, p.z - 0.00014);
        }
    }
    let p = shadowCoordinates(scene.lightProjection, receiver);
    let coverage = shadowWeight(p);
    if (coverage <= 0.0) { return through; }
    let uv = p.xy * vec2f(0.5, -0.5) + 0.5;
    let visibility = textureSampleCompareLevel(mysteryShadowDepth, mysteryShadowSampler, uv, p.z - 0.00015);
    return through * mix(1.0, visibility, coverage);
}
