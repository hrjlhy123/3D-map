// Single-bounce diffuse light from the pre-effects HDR frame. Missing rays
// contribute zero; the regular IBL and AO passes still handle those regions.
fn ssgiHemisphere(direction: vec2f, tangent: vec3f, bitangent: vec3f, normal: vec3f, cosine: f32) -> vec3f {
    let radial = sqrt(1.0 - cosine * cosine);
    return (tangent * direction.x + bitangent * direction.y) * radial + normal * cosine;
}

@fragment fn ssgiFS(@builtin(position) fragment: vec4f) -> @location(0) vec4f {
    let halfPixel = vec2i(fragment.xy);
    let surface = screenSurface(halfPixel);
    let nearFade = 1.0 - smoothstep(23.0, 51.0, surface.distance);
    if (nearFade <= 0.0 || surface.world.z > 22.0) { return vec4f(0.0); }

    let fullColor = textureLoad(mysteryPostHdr, surface.pixel, 0).rgb;
    let luminance = vec3f(0.2126, 0.7152, 0.0722);
    let receiverLight = dot(fullColor, luminance);
    let normal = surface.normal;
    let face = -scene.sun.xyz + normal * dot(scene.sun.xyz, normal);
    let axis = select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), abs(normal.z) > 0.94);
    let tangent = normalize(select(cross(axis, normal), face, dot(face, face) > 0.08));
    let bitangent = cross(normal, tangent);
    let origin = surface.world + normal * (0.075 + 0.0016 * surface.distance);
    let high = scene.options.y > 1.5;
    let rayCount = select(2u, 5u, high);
    let steps = select(5u, 9u, high);
    let reach = select(7.8, 11.5, high);
    let tile = (halfPixel.x & 7) + 8 * (halfPixel.y & 7);
    let jitter = (fract(f32(tile) * 0.61803399) - 0.5) * 0.63;
    var light = vec3f(0.0);
    var confidence = 0.0;

    for (var i = 0u; i < rayCount; i++) {
        // The first lobe sees nearby sunlit frontage. The remaining lobes
        // collect light around the receiver a little higher in the hemisphere.
        let angle = f32(i) * select(2.79, 1.25664, high) + jitter;
        let cosine = select(0.43 + 0.035 * f32(i), 0.27, i == 0u);
        let direction = ssgiHemisphere(vec2f(cos(angle), sin(angle)), tangent, bitangent, normal, cosine);
        let rayReach = reach * (0.84 + 0.32 * fract(0.5 + jitter + f32(i) * 0.618));
        let hit = screenTrace(origin, direction, rayReach, steps, 0.23);
        if (hit.confidence <= 0.0 || hit.distance < 0.30) { continue; }
        let incoming = max(vec3f(0.0), textureLoad(mysteryPostHdr, hit.pixel, 0).rgb);
        let cached = mysteryCachedDiffuseRay(surface.world, direction);
        let residual = max(vec3f(0), incoming - cached);
        let energy = dot(residual, luminance);
        let radiance = residual * min(1.0, 1.45 / max(energy, 0.001));
        let transfer = hit.confidence * (1.0 - smoothstep(reach * 0.24, reach, hit.distance));
        light += radiance * transfer * cosine;
        confidence += transfer;
    }

    // The existing color provides a cheap estimate of the receiver's tint.
    // Screen-space bounce adds radiance once and never supplies another AO mask.
    let tint = mix(vec3f(1.0), clamp(fullColor / max(receiverLight, 0.085), vec3f(0.64), vec3f(1.28)), 0.36);
    let diffuseLevel = 0.36 + 0.64 * smoothstep(0.018, 0.35, receiverLight);
    let glossPreservation = 1.0 - min(0.71, surface.reflectance * 0.93);
    let bounce = light * tint * diffuseLevel * glossPreservation * nearFade * (1.32 / f32(rayCount));
    return vec4f(min(bounce, vec3f(0.17)), nearFade * confidence / f32(rayCount));
}
