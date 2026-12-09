struct Prefilter {
    roughness: f32,
    diffuse: u32,
}

@group(0) @binding(0) var source: texture_cube<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var result: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(3) var<uniform> settings: Prefilter;

fn cubeDirection(uv: vec2f, face: u32) -> vec3f {
    switch face {
        case 0u: { return normalize(vec3f(1.0, -uv.y, -uv.x)); }
        case 1u: { return normalize(vec3f(-1.0, -uv.y, uv.x)); }
        case 2u: { return normalize(vec3f(uv.x, 1.0, uv.y)); }
        case 3u: { return normalize(vec3f(uv.x, -1.0, -uv.y)); }
        case 4u: { return normalize(vec3f(uv.x, -uv.y, 1.0)); }
        default: { return normalize(vec3f(-uv.x, -uv.y, -1.0)); }
    }
}

@compute @workgroup_size(8, 8, 1)
fn prefilter(@builtin(global_invocation_id) id: vec3u) {
    let dimensions = textureDimensions(result);
    if (any(id.xy >= dimensions)) { return; }
    let p = (vec2f(id.xy) + 0.5) * 2.0 / vec2f(dimensions) - 1.0;
    let normal = cubeDirection(p, id.z);
    let axis = select(vec3f(0, 0, 1), vec3f(0, 1, 0), abs(normal.z) > 0.98);
    let tangent = normalize(cross(axis, normal));
    let bitangent = cross(normal, tangent);
    var color = vec3f(0);
    var totalWeight = 0.0;
    let diffuse = settings.diffuse != 0u;
    // The first mip is large and its glossy lobe is narrow. Spend extra
    // samples on broader lobes and the small diffuse irradiance mip.
    let count = select(select(16u, 24u, settings.roughness >= 0.45), 64u, diffuse);
    let alphaSquared = pow(settings.roughness, 4.0);
    for (var sample = 0u; sample < count; sample++) {
        let xi = (f32(sample) + 0.5) / f32(count);
        let phi = fract(f32(reverseBits(sample)) * 2.3283064365386963e-10 + 0.117) * 6.2831853;
        let ggxCosine = sqrt((1.0 - xi) / (1.0 + (alphaSquared - 1.0) * xi));
        let cosine = select(ggxCosine, sqrt(1.0 - xi), diffuse);
        let sine = sqrt(max(0.0, 1.0 - cosine * cosine));
        let direction = tangent * (cos(phi) * sine) + bitangent * (sin(phi) * sine) + normal * cosine;
        let ray = select(reflect(-normal, direction), direction, diffuse);
        let weight = select(max(0.0, dot(normal, ray)), 1.0, diffuse);
        if (weight > 0.0) {
            color += textureSampleLevel(source, sourceSampler, ray, 0.0).rgb * weight;
            totalWeight += weight;
        }
    }
    textureStore(result, vec2i(id.xy), i32(id.z), vec4f(color / max(totalWeight, 0.001), 1.0));
}
