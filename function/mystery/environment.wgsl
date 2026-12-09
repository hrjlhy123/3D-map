// The local cube stores scene radiance and radial distance for parallax.
// Capture shades the nearby geometry without sampling the local cube.
@group(2) @binding(0) var mysteryEnvironment: texture_cube<f32>;
@group(2) @binding(1) var mysteryEnvironmentSampler: sampler;
@group(2) @binding(2) var mysteryContact: texture_2d<f32>;
@group(2) @binding(3) var mysterySkyIBL: texture_cube<f32>;
@group(2) @binding(4) var mysteryPreviousEnvironment: texture_cube<f32>;
@group(2) @binding(5) var mysterySkyPhoto: texture_2d<f32>;
@group(2) @binding(6) var mysterySkySampler: sampler;

const mysteryProbeFar = 165.0;
const mysteryGlossMip = 4.0;
const mysteryDiffuseMip = 5.0;

fn probeDepth(cube: texture_cube<f32>, direction: vec3f) -> f32 {
    let encoded = textureSampleLevel(cube, mysteryEnvironmentSampler, direction, 0).a;
    return clamp(encoded * encoded * mysteryProbeFar, 3.2, mysteryProbeFar);
}

fn parallaxProbeDirection(cube: texture_cube<f32>, offset: vec3f, ray: vec3f, roughness: f32) -> vec3f {
    let offsetSquared = dot(offset, offset);
    let useParallax = (1.0 - smoothstep(0.29, 0.55, roughness)) * smoothstep(0.03, 0.25, offsetSquared);
    if (useParallax <= 0.0 || scene.options.y < 0.5) { return ray; }
    let parallel = dot(offset, ray);
    let lateralSquared = max(0.0, offsetSquared - parallel * parallel);
    let radial = probeDepth(cube, ray);
    if (radial >= 164.0) { return ray; }

    // First intersect the radial depth shell stored by the probe for this ray.
    // Reject large offsets and back-facing/inside hits continuously at boundaries.
    let shell = radial * radial - lateralSquared;
    let travel = sqrt(max(0.0, shell)) - parallel;
    let displaced = sqrt(lateralSquared) / radial;
    let coverage = (1.0 - smoothstep(0.20, 0.68, displaced)) * smoothstep(1.0, 5.0, travel) *
        (1.0 - smoothstep(130.0, 164.0, radial));
    if (coverage <= 0.0) { return ray; }
    let guess = offset + ray * travel;
    let lookup = normalize(guess);
    if (scene.options.y < 1.5 || lateralSquared < 1.0) {
        return normalize(mix(ray, lookup, coverage * useParallax));
    }

    // Refine against the tangent plane only where the two depth samples
    // describe a continuous surface. Tree/sky and facade silhouettes fade
    // toward the original direction instead of stretching foreground color.
    let correctedDepth = probeDepth(cube, lookup);
    let axialDepth = dot(lookup, ray) * correctedDepth;
    let axialDelta = axialDepth - radial;
    let continuity = 1.0 - smoothstep(0.065, 0.30, abs(axialDelta) / radial);
    let validity = smoothstep(0.0, 3.0, axialDepth - parallel) * (1.0 - smoothstep(137.0, 164.0, correctedDepth));
    let delta = axialDelta * radial / correctedDepth;
    let fit = travel + clamp(delta, -0.30 * radial, 0.30 * radial) * continuity;
    let corrected = normalize(offset + ray * clamp(fit, 2.0, mysteryProbeFar));
    return normalize(mix(ray, corrected, coverage * validity * continuity * useParallax));
}

fn localProbeWeight(offset: vec3f, roughness: f32, diffuse: bool) -> f32 {
    let coverage = 1.0 - smoothstep(24.0, 76.0, length(offset));
    return coverage * select(mix(0.96, 0.74, roughness), 0.55, diffuse);
}

fn probeRadiance(cube: texture_cube<f32>, offset: vec3f, direction: vec3f, roughness: f32, mip: f32, diffuse: bool) -> vec4f {
    var weight = localProbeWeight(offset, roughness, diffuse);
    if (weight <= 0.0) { return vec4f(0); }
    var lookup = direction;
    if (!diffuse && roughness < 0.55) {
        lookup = parallaxProbeDirection(cube, offset, direction, roughness);
        if (roughness < 0.30) {
            // Depth is defined only in mip zero. Diffuse convolution and
            // rough specular mips already mix geometry and sky by solid angle.
            let geometry = 1.0 - smoothstep(0.85, 0.997, probeDepth(cube, lookup) / mysteryProbeFar);
            weight *= mix(geometry, 1.0, smoothstep(0.10, 0.30, roughness));
            if (weight <= 0.0) { return vec4f(0); }
        }
    }
    return vec4f(textureSampleLevel(cube, mysteryEnvironmentSampler, lookup, mip).rgb, weight);
}

fn sampleMysteryEnvironment(world: vec3f, direction: vec3f, roughness: f32, mip: f32, diffuse: bool) -> vec3f {
    let sky = textureSampleLevel(mysterySkyIBL, mysteryEnvironmentSampler, direction, mip).rgb;
    if (scene.options.w < 0.5) { return sky; }
    let current = probeRadiance(mysteryEnvironment, world - scene.probe.xyz, direction, roughness, mip, diffuse);
    let result = mix(sky, current.rgb, current.a);
    if (scene.previousProbe.w <= 0.001) { return result; }
    let previous = probeRadiance(mysteryPreviousEnvironment, world - scene.previousProbe.xyz, direction, roughness, mip, diffuse);
    return mix(result, mix(sky, previous.rgb, previous.a), scene.previousProbe.w);
}

fn sampleMysteryIBL(world: vec3f, direction: vec3f, roughness: f32) -> vec3f {
    return sampleMysteryEnvironment(world, direction, roughness, saturate(roughness) * mysteryGlossMip, false);
}

fn sampleMysteryIrradiance(world: vec3f, direction: vec3f) -> vec3f {
    return sampleMysteryEnvironment(world, direction, 1.0, mysteryDiffuseMip, true);
}

fn mysteryCachedDiffuseRay(world: vec3f, direction: vec3f) -> vec3f {
    if (scene.options.w < 0.5 || scene.effectOptions.w < 0.5) { return vec3f(0); }
    // The convolved diffuse IBL includes this much local scene radiance
    // already; SSGI only adds the positive residual for the same ray.
    let weight = localProbeWeight(world - scene.probe.xyz, 1.0, true);
    let current = textureSampleLevel(mysteryEnvironment, mysteryEnvironmentSampler, direction, 1).rgb * weight;
    if (scene.previousProbe.w <= 0.001) { return current; }
    let oldWeight = localProbeWeight(world - scene.previousProbe.xyz, 1.0, true);
    let previous = textureSampleLevel(mysteryPreviousEnvironment, mysteryEnvironmentSampler, direction, 1).rgb * oldWeight;
    return mix(current, previous, scene.previousProbe.w);
}

fn sampleMysteryReflection(world: vec3f, ray: vec3f, sky: vec3f, roughness: f32) -> vec3f {
    if (scene.effectOptions.w < 0.5) { return sky; }
    return sampleMysteryIBL(world, ray, roughness);
}

fn mysteryPhotographicSky(ray: vec3f) -> vec3f {
    // Rotate longitude and warp elevation smoothly so the measured solar
    // center follows the same direction as the raster shadow and BRDF key.
    const sourceSunU = 0.59515;
    const sourceSunElevation = 0.835796;
    let east = normalize(scene.sun.xy);
    let north = vec2f(-east.y, east.x);
    let phi = atan2(dot(ray.xy, north), dot(ray.xy, east) + 0.000001);
    let elevation = asin(clamp(ray.z, -1.0, 1.0));
    let lightElevation = asin(scene.sun.z);
    let bend = (sourceSunElevation - lightElevation) / max(0.25, sin(2.0 * lightElevation));
    let remappedElevation = elevation + bend * sin(2.0 * elevation);
    let uv = vec2f(sourceSunU + phi * 0.15915494, (0.5 - remappedElevation * 0.31830989) * (1024.0 / 514.0));
    let photo = textureSampleLevel(mysterySkyPhoto, mysterySkySampler, uv, 0).rgb;
    // Bring blue-sky exposure into the daylight range of the scene while
    // keeping neutral clouds and the solar halo near their photographed hue.
    let blue = smoothstep(0.06, 0.48, (photo.b - photo.r) / max(0.06, photo.b));
    let radiance = photo * mix(vec3f(1.18), vec3f(1.49, 1.83, 1.40), blue) + vec3f(0.012, 0.028, 0.040) * blue;
    if (ray.z >= 0.095) { return radiance; }
    return mix(mysterySkyColor(ray), radiance, smoothstep(-0.002, 0.095, ray.z));
}

fn mysteryVisibleSky(ray: vec3f) -> vec3f {
    if (scene.cascade.w < 0.5) { return mysteryVolumetricSky(ray); }
    return mysteryPhotographicSky(ray);
}

fn mysterySkyForProbe(ray: vec3f) -> vec3f {
    let ground = vec3f(0.20, 0.17, 0.13);
    if (ray.z < -0.48) { return ground; }
    var radiance = mysteryVisibleSky(ray);
    let solarAngle = dot(ray, scene.sun.xyz);
    if (solarAngle > 0.975) {
        // Directional lighting supplies the concentrated solar energy. Keep
        // the photographed aureole and smoothly limit the bright core in IBL.
        let limit = mix(9.0, 2.8, smoothstep(0.982, 0.9989, solarAngle));
        radiance = mix(radiance, min(radiance, limit * vec3f(1.0, 0.957, 0.907)), smoothstep(0.975, 0.993, solarAngle));
    }
    return mix(ground, radiance, smoothstep(-0.48, 0.065, ray.z));
}

fn mysteryAmbientOcclusion(world: vec3f, normal: vec3f) -> f32 {
    let influence = (1.0 - smoothstep(0.25, 2.5, world.z));
    if (scene.options.w < 0.5 || influence <= 0.0) { return 1.0; }
    let uv = (world.xy - scene.probe.xy) / (2.0 * scene.probe.w) + 0.5;
    let border = max(abs(uv.x - 0.5), abs(uv.y - 0.5));
    if (border > 0.475) { return 1.0; }
    let step = 1.0 / vec2f(textureDimensions(mysteryContact));
    let a = textureSampleLevel(mysteryContact, mysteryEnvironmentSampler, uv + step * vec2f(1.55, 0.05), 0).r;
    let b = textureSampleLevel(mysteryContact, mysteryEnvironmentSampler, uv + step * vec2f(-0.70, 1.43), 0).r;
    let c = textureSampleLevel(mysteryContact, mysteryEnvironmentSampler, uv + step * vec2f(-0.71, -1.43), 0).r;
    let d = textureSampleLevel(mysteryContact, mysteryEnvironmentSampler, uv, 0).r;
    let strength = mix(0.48, 0.79, max(0.0, normal.z));
    return 1.0 - ((a + b + c) * 0.24 + d * 0.28) * influence * strength * (1.0 - smoothstep(0.43, 0.475, border));
}

@vertex fn contactVS(vertex: Vertex) -> Surface {
    var out: Surface;
    let local = (vertex.position.xy - scene.probe.xy) / scene.probe.w;
    out.clip = vec4f(local.x, -local.y, 0.0, 1.0);
    out.world = vertex.position;
    out.uv = vertex.uv;
    out.normal = vertex.normal;
    out.material = vertex.material;
    return out;
}

@fragment fn contactFS(in: Surface) -> @location(0) f32 {
    let kind = u32(in.material.x);
    switch kind {
        case 2u: { return 1.0; }
        case 4u: { return 0.47; }
        case 8u: { return select(0.0, 0.88, in.world.z < 1.0); }
        case 9u, 12u: { return 0.93; }
        case 7u: { return select(0.17, 0.0, in.world.z < 0.2); }
        default: { return 0.0; }
    }
}

@fragment fn probeFS(in: Surface) -> @location(0) vec4f {
    let kind = u32(in.material.x);
    let style = u32(in.material.y);
    let toProbe = scene.eyeTime.xyz - in.world;
    let probeDistance = length(toProbe);
    let view = toProbe / max(probeDistance, 0.001);
    let uvFootprint = max(length(dpdx(in.uv)), length(dpdy(in.uv)));
    let worldFootprint = max(length(dpdx(in.world)), length(dpdy(in.world)));
    var normal = normalize(in.normal);
    let foliageCard = kind == 7u && in.material.z > 0.5 && in.material.z < 1.5;
    if (foliageCard) {
        if (foliageCoverage(in.uv, in.material.y) < 0.5) { discard; }
        normal = select(-normal, normal, dot(normal, view) >= 0.0);
    }
    var color = vec3f(0.12, 0.12, 0.11);
    var glazing = 0.0;
    var emission = vec3f(0);
    switch kind {
        case 0u: { color = vec3f(0.077, 0.082, 0.09); }
        case 1u: {
            let family = style % 5u;
            let masonry = (style / 7u + family) % 5u;
            let materialTint = wallPalette(masonry);
            let mottling = surfaceNoise(in.world.xy * 0.38 + in.world.z * 0.19);
            color = materialTint * (0.78 + mottling * 0.36);
            let stone = masonry == 2u || masonry == 3u;
            let size = select(vec2f(0.25, 0.078), vec2f(0.56, 0.29), stone);
            let relief = 1.0 - smoothstep(size.y * 0.29, size.y * 0.85, uvFootprint);
            if (relief > 0.002) {
                let profile = MasonryProfile(size, select(0.0032, 0.0049, stone),
                    select(0.0145, 0.0218, stone), select(0.0175, 0.026, stone));
                let wall = in.uv + vec2f(f32(style) * 0.13, 0);
                let joint = masonryDepth(wall, profile);
                let brickTone = 0.80 + noiseHash(floor(masonryCell(wall, profile.size))) * 0.35;
                let mortar = mix(vec3f(0.155, 0.145, 0.130), materialTint, 0.16);
                color = mix(color, mix(color * brickTone, mortar * (1.0 - joint * 0.32), joint * 0.84), relief);
            }
            let pitch = array<f32, 5>(2.7, 3.1, 3.6, 2.4, 4.2)[family];
            let height = max(2.4, abs(in.material.z));
            let story = in.uv.y * max(1.0, round(height / 3.3)) / height;
            let pane = fract(vec2f(in.uv.x / pitch + 0.5, story));
            let shop = in.material.z < 0.0 && story < 1.0;
            let center = vec2f(0.5, select(0.56, 0.485, shop));
            let span = vec2f(select(0.31, 0.41, shop), select(0.26, 0.385, shop));
            let aa = clamp(uvFootprint * 0.26, 0.009, 0.12);
            let detail = 1.0 - smoothstep(0.36, 1.05, uvFootprint);
            let trim = boxShape(pane, center, span + vec2f(0.033, 0.026), aa) * detail;
            let opening = boxShape(pane, center, span, aa) * detail;
            let muntins = max(1.0 - smoothstep(0.016, 0.035 + aa, abs(pane.x - 0.50)),
                1.0 - smoothstep(0.014, 0.028 + aa, abs(pane.y - center.y - 0.036)));
            color = mix(color, materialTint * 1.28 + vec3f(0.034), trim);
            color = mix(color, vec3f(0.038, 0.051, 0.058), opening);
            glazing = opening * (1.0 - muntins * 0.93);
        }
        case 2u: { color = vec3f(0.27, 0.26, 0.24); }
        case 3u: { color = vec3f(0.40, 0.39, 0.36); }
        case 4u: { color = vec3f(0.10, 0.22, 0.16); }
        case 5u: { color = vec3f(0.053, 0.082, 0.098); glazing = 1.0; }
        case 6u: { color = vec3f(0.079, 0.086, 0.085); }
        case 7u: {
            let leaf = mysteryFoliage(style, in.material.z, in.world, in.uv, normal, probeDistance, worldFootprint, 0.5);
            color = leaf.base;
            emission = leaf.emissive;
        }
        case 8u: { color = vec3f(0.16, 0.11, 0.065); }
        case 9u: { color = mix(vec3f(0.13, 0.16, 0.18), vec3f(0.29, 0.11, 0.083), noiseHash(vec2f(f32(style), 13.0))); }
        case 10u: { color = vec3f(0.46, 0.40, 0.24); }
        case 11u: { color = vec3f(0.11, 0.076, 0.039); }
        case 12u: { color = vec3f(0.031, 0.033, 0.035); }
        default: {}
    }
    let nDotL = max(0.0, dot(normal, scene.sun.xyz));
    let sun = mysterySunRadiance() * (0.31831 * nDotL *
        mysteryShadowVisibility(in.world, normal, probeDistance));
    let facingSky = saturate(normal.z * 0.5 + 0.5);
    let bounce = mix(vec3f(0.135, 0.115, 0.091), mysterySkyColor(vec3f(0, 0, 1)), (0.29 + 0.56 * facingSky));
    var radiance = color * (sun + bounce) + emission;
    if (glazing > 0.001) {
        let reflected = reflect(-view, normal);
        let grazing = 1.0 - saturate(dot(view, normal));
        let reflection = mysterySkyForProbe(reflected) * smoothstep(-0.29, 0.24, reflected.z);
        let fresnel = 0.13 + 0.46 * grazing * grazing * grazing;
        radiance = mix(radiance, reflection, fresnel * glazing);
    }
    return vec4f(radiance, sqrt(clamp(probeDistance / mysteryProbeFar, 0.0, 1.0)));
}

@fragment fn probeSkyFS(input: MysterySkyVertex) -> @location(0) vec4f {
    let far = scene.inverseViewProjection * vec4f(input.ndc, 1.0, 1.0);
    let ray = normalize(far.xyz - scene.eyeTime.xyz * far.w);
    return vec4f(mysterySkyForProbe(ray), 1.0);
}

@fragment fn skyIblFS(input: MysterySkyVertex) -> @location(0) vec4f {
    let far = scene.inverseViewProjection * vec4f(input.ndc, 1.0, 1.0);
    let ray = normalize(far.xyz - scene.eyeTime.xyz * far.w);
    return vec4f(mysterySkyForProbe(ray), 1.0);
}
