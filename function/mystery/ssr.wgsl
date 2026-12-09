// Resolve only the portion of the glossy response already supplied by the
// environment. The signed correction leaves that response intact on a miss.
fn ssrIncidentRadiance(hit: ScreenHit, roughness: f32) -> vec3f {
    let size = vec2i(textureDimensions(mysteryPostHdr));
    let center = textureLoad(mysteryPostHdr, hit.pixel, 0).rgb;
    if (scene.options.y < 1.5) { return center; }

    // A few same-depth taps soften rough hits without crossing silhouettes.
    let depth = postDepth(hit.pixel, size);
    let viewDistance = postViewDistance(depth);
    let radius = i32(clamp(round(roughness * (3.0 + hit.distance * 0.45)), 1.0, 4.0));
    let around = array<vec2i, 4>(vec2i(1, 0), vec2i(-1, 0), vec2i(0, 1), vec2i(0, -1));
    var filtered = center * 2.2;
    var total = 2.2;
    for (var i = 0u; i < 4u; i += 1u) {
        let pixel = clamp(hit.pixel + around[i] * radius, vec2i(0), size - 1);
        let neighbor = postDepth(pixel, size);
        if (neighbor >= 1.0) { continue; }
        let gap = abs(postViewDistance(neighbor) - viewDistance);
        let weight = 1.0 - smoothstep(0.09, 0.24 + viewDistance * 0.011, gap);
        if (weight <= 0.01) { continue; }
        filtered += textureLoad(mysteryPostHdr, pixel, 0).rgb * weight;
        total += weight;
    }
    return filtered / total;
}

@fragment fn ssrFS(@builtin(position) fragment: vec4f) -> @location(0) vec4f {
    let halfPixel = vec2i(fragment.xy);
    let size = vec2i(textureDimensions(mysteryPostHdr));
    let sourcePixel = aoDepthPixel(halfPixel, size);
    let sourceUv = (vec2f(sourcePixel) + 0.5) / vec2f(size);
    let boundary = min(min(sourceUv.x, sourceUv.y), min(1.0 - sourceUv.x, 1.0 - sourceUv.y));
    let sourceFade = smoothstep(0.045, 0.14, boundary);
    if (sourceFade <= 0.0) { return vec4f(0); }
    let encoded = textureLoad(mysteryPostHdr, sourcePixel, 0).a;
    if (screenMaterial(encoded).reflectance < 0.034) { return vec4f(0); }
    let surface = screenSurface(halfPixel);
    if (surface.distance > 69.0) { return vec4f(0); }

    let toEye = scene.eyeTime.xyz - surface.world;
    let view = normalize(toEye);
    let ray = normalize(reflect(-view, surface.normal));
    if (dot(ray, surface.normal) < 0.018) { return vec4f(0); }

    let high = scene.options.y > 1.5;
    let sharpGlass = surface.roughness < 0.10;
    let clearcoat = surface.roughness >= 0.10 && surface.roughness < 0.20;
    let distanceFade = 1.0 - smoothstep(34.0, select(56.0, 68.0, high), surface.distance);
    let roughnessFade = 1.0 - smoothstep(0.39, 0.73, surface.roughness);
    let reach = mix(36.0, 17.0, saturate(surface.roughness * 1.25));
    let origin = surface.world + surface.normal * (0.054 + surface.distance * 0.0011);
    let thickness = mix(0.13, 0.25, surface.roughness) + surface.distance * 0.0014;
    let hit = screenTrace(origin, ray, reach, select(12u, 21u, high), thickness);
    if (hit.confidence <= 0.03) { return vec4f(0); }
    let hitDepth = postDepth(hit.pixel, size);
    let hitPoint = postWorld(hit.pixel, hitDepth, size);
    // Coplanar geometry just outside a window frame is a false reflection.
    let clearance = dot(hitPoint - surface.world, surface.normal);
    let separation = smoothstep(0.10, 0.40, clearance);
    if (separation <= 0.0) { return vec4f(0); }

    var fallback: vec3f;
    if (sharpGlass) {
        let sky = mysterySkyColor(ray) * smoothstep(-0.55, 0.18, ray.z);
        fallback = sampleMysteryReflection(surface.world, ray, sky, surface.roughness);
    } else if (scene.effectOptions.w > 0.5) {
        // The automotive tag substitutes the sharp coat lobe. Its
        // rougher metallic substrate retains its own environment response.
        let dominant = normalize(mix(ray, surface.normal, surface.roughness * surface.roughness * 0.47));
        fallback = sampleMysteryIBL(surface.world, select(dominant, ray, clearcoat), surface.roughness);
    } else {
        fallback = vec3f(0);
    }
    let reflected = clamp(ssrIncidentRadiance(hit, surface.roughness), vec3f(0), vec3f(3.25));
    let weight = hit.confidence * sourceFade * separation * surface.reflectance * roughnessFade * distanceFade;
    // Low-resolution edge hits can underestimate glossy radiance. Keep a
    // portion of the filtered probe response even on a strong screen hit.
    let correction = clamp(reflected - fallback, -fallback * 0.58, vec3f(1.4));
    return vec4f(correction * weight, hit.confidence);
}
