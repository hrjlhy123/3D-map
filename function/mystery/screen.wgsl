// Integers up to 2047 are exact in the existing half-float HDR alpha channel.
// 5 bits for ambient share, 4 for specular response, 2 for roughness.
fn packScreenMaterial(ambient: f32, reflectance: f32, roughness: u32) -> f32 {
    let ao = u32(round(saturate(ambient) * 31.0));
    let strength = u32(round(clamp(reflectance, 0.0, 0.5625) / 0.0375));
    return f32(ao | (strength << 5u) | ((roughness & 3u) << 9u));
}

struct ScreenMaterial {
    ambient: f32,
    reflectance: f32,
    roughness: f32,
}

fn screenMaterial(encoded: f32) -> ScreenMaterial {
    let bits = u32(encoded);
    let roughness = array<f32, 4>(0.07, 0.135, 0.43, 0.60)[(bits >> 9u) & 3u];
    return ScreenMaterial(f32(bits & 31u) / 31.0, f32((bits >> 5u) & 15u) * 0.0375, roughness);
}

struct ScreenSurface {
    pixel: vec2i,
    world: vec3f,
    normal: vec3f,
    distance: f32,
    ambient: f32,
    roughness: f32,
    reflectance: f32,
}

fn screenSurface(halfPixel: vec2i) -> ScreenSurface {
    let size = vec2i(textureDimensions(mysteryPostDepth));
    let pixel = aoDepthPixel(halfPixel, size);
    let depth = postDepth(pixel, size);
    let eyeDistance = postViewDistance(depth);
    let invalid = ScreenSurface(pixel, vec3f(0), vec3f(0, 0, 1), 1e6, 0, 1, 0);
    if (depth >= 1.0 || eyeDistance > 69.0) { return invalid; }
    let material = screenMaterial(textureLoad(mysteryPostHdr, pixel, 0).a);
    let point = postWorld(pixel, depth, size);
    let rawNormal = cross(postTangent(pixel, vec2i(1, 0), depth, point, size),
                          postTangent(pixel, vec2i(0, 1), depth, point, size));
    if (dot(rawNormal, rawNormal) < 1e-14) { return invalid; }
    let normal = normalize(rawNormal);
    let oriented = select(-normal, normal, dot(normal, scene.eyeTime.xyz - point) > 0.0);
    return ScreenSurface(pixel, point, oriented, eyeDistance, material.ambient, material.roughness, material.reflectance);
}

struct ScreenHit {
    pixel: vec2i,
    distance: f32,
    confidence: f32,
}

struct RayDepth {
    uv: vec2f,
    pixel: vec2i,
    gap: f32,
    valid: bool,
}

fn rayDepth(point: vec3f, size: vec2i) -> RayDepth {
    let clip = scene.viewProjection * vec4f(point, 1);
    let uv = clip.xy / max(clip.w, 0.01) * vec2f(0.5, -0.5) + 0.5;
    if (clip.w <= 0.33 || any(uv < vec2f(0)) || any(uv >= vec2f(1))) {
        return RayDepth(uv, vec2i(0), 0, false);
    }
    let pixel = vec2i(uv * vec2f(size));
    let depth = postDepth(pixel, size);
    return RayDepth(uv, pixel, clip.w - postViewDistance(depth), true);
}

// Trace in world-space metres and test signed view depth. A crossing is
// refined to reject depth discontinuities that only appear to be hits.
fn screenTrace(origin: vec3f, direction: vec3f, maxDistance: f32, steps: u32, thickness: f32) -> ScreenHit {
    let size = vec2i(textureDimensions(mysteryPostDepth));
    let miss = ScreenHit(vec2i(0), 0, 0);
    let start = rayDepth(origin, size);
    if (!start.valid) { return miss; }
    var previousDistance = 0.0;
    var previousGap = start.gap;
    for (var i = 0u; i < steps; i++) {
        let s = (f32(i) + 1.0) / f32(steps);
        let travel = 0.045 + maxDistance * s * (0.24 + 0.76 * s);
        var probe = rayDepth(origin + direction * travel, size);
        if (!probe.valid) { break; }
        let coarseGap = probe.gap;
        if (probe.gap >= 0.0 && previousGap < 0.0 && travel > 0.14) {
            var lo = previousDistance;
            var hi = travel;
            for (var j = 0u; j < 3u; j++) {
                let t = (lo + hi) * 0.5;
                let mid = rayDepth(origin + direction * t, size);
                if (!mid.valid || mid.gap < 0.0) {
                    lo = t;
                } else {
                    hi = t;
                    probe = mid;
                }
            }
            let allowance = thickness * (1.0 + 0.019 * hi);
            if (probe.gap < allowance && hi > 0.11) {
                let boundary = min(min(probe.uv.x, probe.uv.y), min(1.0 - probe.uv.x, 1.0 - probe.uv.y));
                let confidence = smoothstep(0.012, 0.09, boundary) *
                    (1.0 - smoothstep(allowance * 0.36, allowance, probe.gap));
                return ScreenHit(probe.pixel, hi, confidence);
            }
        }
        previousGap = coarseGap;
        previousDistance = travel;
    }
    return miss;
}
