struct StreetMaterial {
    base: vec3f,
    normal: vec3f,
    roughness: f32,
    emissive: vec3f,
}

// Return a smooth noise value and its two analytic partial derivatives. This
// keeps the relief on a steep view from needing multiple height lookups.
fn streetNoiseGradient(p: vec2f) -> vec3f {
    let cell = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    let du = 6.0 * f * (1.0 - f);
    let a = noiseHash(cell);
    let b = noiseHash(cell + vec2f(1, 0));
    let c = noiseHash(cell + vec2f(0, 1));
    let d = noiseHash(cell + vec2f(1));
    let lower = mix(a, b, u.x);
    let upper = mix(c, d, u.x);
    return vec3f(mix(lower, upper, u.y), mix(b - a, d - c, u.y) * du.x, (upper - lower) * du.y);
}

fn streetRelief(normal: vec3f, worldSlope: vec3f) -> vec3f {
    return normalize(normal - worldSlope + normal * dot(normal, worldSlope));
}

struct MasonryProfile {
    size: vec2f,
    grout: f32,
    bevel: f32,
    relief: f32,
}

fn masonryCell(uv: vec2f, size: vec2f) -> vec2f {
    let p = uv / size;
    return vec2f(p.x + fract(floor(p.y) * 0.5), p.y);
}

fn masonryDepth(uv: vec2f, profile: MasonryProfile) -> f32 {
    let edge = (0.5 - abs(fract(masonryCell(uv, profile.size)) - 0.5)) * profile.size;
    return 1.0 - smoothstep(profile.grout, profile.bevel, min(edge.x, edge.y));
}

// The coarse slope of the same height field supplies the normal-only LOD.
// A wider bevel filters the edge when the brick joint covers only a few pixels.
fn masonryBevelSlope(uv: vec2f, profile: MasonryProfile, footprint: f32) -> vec2f {
    let axis = fract(masonryCell(uv, profile.size)) - 0.5;
    let edge = (0.5 - abs(axis)) * profile.size;
    let width = (profile.bevel - profile.grout) + footprint * 0.80;
    let t = saturate((min(edge.x, edge.y) - profile.grout) / width);
    let slope = 6.0 * t * (1.0 - t) * profile.relief / width;
    let horizontalEdge = smoothstep(-0.003, 0.003, edge.x - edge.y);
    return mix(vec2f(sign(axis.x), 0), vec2f(0, sign(axis.y)), horizontalEdge) * slope;
}

fn mysteryMasonryPOM(uv: vec2f, eye: vec3f, profile: MasonryProfile, fade: f32) -> vec2f {
    let initialDepth = masonryDepth(uv, profile);
    if (initialDepth < 0.002) { return uv; }
    let shift = eye.xy / max(0.23, eye.z) * profile.relief * fade;
    // A nearly frontal view needs only a few layers. At grazing angles, more
    // layers resolve the first hit without causing the ray to cross a full brick.
    let maximumSteps = select(8.0, 12.0, scene.options.y > 1.5);
    let stepCount = u32(round(mix(4.0, maximumSteps, (1.0 - saturate(eye.z)) * fade)));
    let stepSize = 1.0 / f32(stepCount);
    var low = 0.0;
    var lowGap = -initialDepth;
    var high = 1.0;
    var highGap = 0.0;
    for (var i = 1u; i <= stepCount; i += 1u) {
        high = f32(i) * stepSize;
        highGap = high - masonryDepth(uv - shift * high, profile);
        if (highGap >= 0.0) { break; }
        low = high;
        lowGap = highGap;
    }
    let fraction = saturate(-lowGap / max(0.0001, highGap - lowGap));
    return uv - shift * mix(low, high, fraction);
}

fn masonrySunVisibility(uv: vec2f, sun: vec3f, depth: f32, profile: MasonryProfile, fade: f32) -> f32 {
    let stepDepth = depth * 0.39;
    let stepUv = sun.xy / max(0.16, sun.z) * profile.relief * stepDepth;
    let gap = depth - stepDepth - masonryDepth(uv + stepUv, profile);
    return 1.0 - 0.46 * fade * smoothstep(0.04, 0.38, gap);
}

// Geometric normal variation widens the GGX lobe in squared alpha space.
// Cap the kernel to keep genuine highlights on smooth, close geometry.
fn filteredGlossRoughness(roughness: f32, variance: f32) -> f32 {
    let alpha = roughness * roughness;
    return min(1.0, sqrt(sqrt(alpha * alpha + variance)));
}

// Brick faces carry fired-clay relief, while recessed mortar stays coarser.
// XY is the detail normal's tangent correction, Z modulates albedo, W is
// the roughness offset. Pixel footprint suppresses subpixel grain highlights.
fn mysteryBrickDetail(uv: vec2f, worldPixel: f32, distance: f32, joint: f32) -> vec4f {
    let facing = 1. - smoothstep(.006, .032, worldPixel);
    let fade = facing * (1. - smoothstep(15., 37., distance));
    if (fade <= .001) { return vec4f(0., 0., 1., 0.); }
    let broad = streetNoiseGradient(uv * vec2f(22.3, 30.1) + vec2f(71.4, -47.0));
    let poreScale = (1. - smoothstep(.004, .011, worldPixel)) * fade;
    var detail = vec3f(.5, 0., 0.);
    if (poreScale > .01 && scene.options.y > 1.) {
        detail = streetNoiseGradient(uv * vec2f(76.7, 64.5) + broad.xx * .22);
    }
    let weathered = smoothstep(.28, .80, broad.x);
    let brickSlope = -broad.yz * (.100 * fade) - detail.yz * (.057 * poreScale);
    let mortar = saturate(joint);
    let faceVariation = 1. + (weathered - .5) * (.24 * fade) + (detail.x - .5) * .14 * poreScale;
    let roughness = (.12 * (weathered - .45) + mortar * .09) * fade;
    return vec4f(brickSlope * (1. - mortar * .71), faceVariation, roughness);
}

// A cell holds a single irregular stone embedded in the underlying binder.
// Its support stays inside its cell, so the height and slope meet at zero.
fn asphaltStone(p: vec2f) -> vec4f {
    let id = floor(p);
    let random = noiseHash(id);
    let random2 = noiseHash(id + 51.19);
    let q = fract(p) - (vec2f(0.39) + vec2f(random, random2) * 0.22);
    let radius = mix(0.19, 0.34, random2);
    let metric = vec2f(mix(1.0, 1.47, random), mix(1.0, 1.31, random2));
    let r = radius * radius;
    let s = saturate(1.0 - dot(q * metric, q) / r);
    let slope = -4.0 * s * q * metric * metric / r;
    return vec4f(s * s, slope, noiseHash(id + 103.71));
}

fn mysteryAsphalt(world: vec3f, normal: vec3f, distance: f32,
    worldPixel: f32, zone: f32, grain: f32) -> StreetMaterial {
    let p = world.xy;
    // Different sections of road age at different rates. Durability changes
    // across several metres and each resurfaced section has a narrow seam.
    let cell = p * vec2f(0.118, 0.141);
    let id = floor(cell);
    let age = noiseHash(id + 24.17);
    let center = vec2f(0.30) + vec2f(age, noiseHash(id + 271.27)) * 0.40;
    let size = vec2f(0.13 + 0.14 * age, 0.08 + 0.10 * noiseHash(id + 15.23));
    let patchMask = boxShape(fract(cell), center, size, 0.010);
    let shoulder = boxShape(fract(cell), center, size + 0.014, 0.012);
    let repairWeight = smoothstep(0.68, 0.83, age);
    let repair = patchMask * repairWeight;
    let seam = (shoulder - patchMask) * repairWeight;
    var base = mix(vec3f(0.063, 0.065, 0.068), vec3f(0.096, 0.089, 0.081), zone);
    base *= 0.86 + grain * 0.24;
    base = mix(base, base * vec3f(0.67, 0.71, 0.75), repair * 0.80);
    base *= 1.0 - seam * 0.17;
    var roughness = mix(0.80, 0.68, repair);
    var n = normal;

    let detail = 1.0 - max(smoothstep(27.0, 70.0, distance), smoothstep(0.022, 0.15, worldPixel));
    if (detail > 0.0) {
        let grit = streetNoiseGradient(p * 10.4);
        let mottling = surfaceNoise(p * 1.37 + 21.5);
        let damp = smoothstep(0.56, 0.80, grain + 0.23 * (mottling - 0.5)) * detail;
        base *= 1.0 + (grit.x - 0.5) * 0.21 * detail - damp * 0.24;
        roughness += (0.13 * (grit.x - 0.46) - damp * 0.11) * detail;
        var slope = grit.yz * 0.045 * detail;

        // Irregular bitumen repairs are sparse and remain fixed to the world.
        let tarPoint = p * vec2f(0.43, 0.74);
        let tear = fract(tarPoint.x + 0.16 * mottling + noiseHash(vec2f(floor(tarPoint.y * 0.24), 31.2))) - 0.5;
        let width = 0.003 + min(0.016, worldPixel * 0.30);
        let tar = (1.0 - smoothstep(0.001, width, abs(tear))) *
            smoothstep(0.64, 0.85, noiseHash(floor(tarPoint * vec2f(0.49, 0.22)))) * detail;
        base *= 1.0 - 0.41 * tar;
        roughness -= 0.23 * tar;

        let resolveStone = (1.0 - smoothstep(0.011, 0.038, worldPixel)) *
            (1.0 - smoothstep(16.0, 27.0, distance));
        if (resolveStone > 0.0 && scene.options.y >= 1.0) {
            let axis = vec2f(.845, .535);
            let stoneSpace = vec2f(dot(p, axis), dot(p, vec2f(-axis.y, axis.x)));
            let stone = asphaltStone(stoneSpace * 36.5 + vec2f(0.39, 0.23) + grit.yz * 0.20);
            let stoneSlope = vec2f(stone.y * axis.x - stone.z * axis.y, stone.y * axis.y + stone.z * axis.x);
            let coat = mix(.48, .91, stone.w);
            let mineral = mix(vec3f(-0.46, -0.44, -0.39), vec3f(1.30, 1.14, .93), stone.w);
            let fineFade = (1.0 - smoothstep(0.006, 0.020, worldPixel)) * resolveStone;
            base *= 1.0 + mineral * stone.x * resolveStone;
            roughness = mix(roughness, coat, stone.x * resolveStone);
            slope += stoneSlope * .067 * resolveStone;
            if (fineFade > .01 && scene.options.y > 1.) {
                let fine = streetNoiseGradient(stoneSpace * 83.0 + vec2f(14.37, 91.1));
                let microSlope = vec2f(fine.y * axis.x - fine.z * axis.y, fine.y * axis.y + fine.z * axis.x);
                base *= 1.0 + (fine.x - .5) * .41 * fineFade;
                slope += microSlope * .054 * fineFade;
                roughness += (fine.x - .5) * .10 * fineFade;
            }
        }
        n = streetRelief(normal, vec3f(slope, 0));
    }
    return StreetMaterial(base, n, clamp(roughness, .51, .96), vec3f(0));
}

fn mysteryConcrete(style: u32, paving: bool, world: vec3f, normal: vec3f, distance: f32,
    worldPixel: f32, grain: f32) -> StreetMaterial {
    let z = world.z;
    let curb = paving && style > 0u;
    let x = world.x;
    let y = world.y;
    let p = vec2f(x - y * 0.03, y + x * 0.03);
    let detail = 1.0 - max(smoothstep(35.0, 100.0, distance), smoothstep(0.028, 0.21, worldPixel));
    var base = select(vec3f(0.32, 0.308, 0.284), vec3f(0.285, 0.273, 0.247), curb);
    base *= 0.84 + 0.31 * grain;
    var n = normal;
    var roughness = .81;

    if (detail > 0.0) {
        let place = select(p + z * vec2f(0.4, 0.79), p, paving && normal.z > 0.95);
        let speckle = streetNoiseGradient(place * 17.4 + vec2f(10.3, 20.1));
        let runoff = surfaceNoise(place * vec2f(1.7, 0.7) + 9.85);
        let stain = smoothstep(0.57, 0.87, runoff);
        base *= 1.0 + (0.19 * (speckle.x - 0.5) - 0.24 * stain) * detail;
        var slope = speckle.yz * (0.056 * detail);
        roughness += (.13 * (speckle.x - .5) - .09 * stain) * detail;
        let resolvePores = (1.0 - smoothstep(.008, .033, worldPixel)) * detail;
        if (resolvePores > .01 && scene.options.y >= 1.) {
            let pores = streetNoiseGradient(place * 55.9 + vec2f(95.1, 17.1));
            let pit = smoothstep(.64, .91, pores.x);
            base *= 1. - .29 * pit * resolvePores;
            slope -= pores.yz * (.070 * pit * resolvePores);
            roughness += (pit - .19) * .21 * resolvePores;
        }
        if (paving && !curb) {
            let tile = p / vec2f(1.38, 1.51);
            let t = fract(tile) - 0.5;
            let cellEdge = (0.5 - abs(t)) * vec2f(1.38, 1.51);
            let edge = min(cellEdge.x, cellEdge.y);
            let aa = clamp(worldPixel * 0.48, 0.002, 0.036);
            let joint = 1.0 - smoothstep(max(0.0, 0.007 - aa), 0.011 + aa, edge);
            let lip = smoothstep(0.008, 0.020, edge) * (1.0 - smoothstep(0.020, 0.037, edge));
            let slab = noiseHash(floor(tile) + 8.42);
            base *= 1.0 + (0.18 * (slab - 0.5) - 0.56 * joint - 0.08 * lip) * detail;
            roughness += .12 * joint * detail;
            let towardEdge = select(vec2f(0, sign(t.y)), vec2f(sign(t.x), 0), cellEdge.x < cellEdge.y);
            slope -= towardEdge * lip * 0.40 * detail;
        }
        n = streetRelief(normal, vec3f(slope, (speckle.x - 0.5) * 0.05 * detail));
    }
    if (curb) {
        let concreteFace = mix(0.62, 1.0, normal.z);
        let residue = smoothstep(0.0, 0.048, z);
        base *= concreteFace * mix(0.79, 1.0, residue);
    }
    return StreetMaterial(base, n, clamp(roughness, .65, .97), vec3f(0));
}

fn mysteryFoliage(style: u32, aux: f32, world: vec3f, uv: vec2f, normal: vec3f,
    distance: f32, worldPixel: f32, grain: f32) -> StreetMaterial {
    let hue = noiseHash(vec2f(f32(style), 1.1));
    let broad = surfaceNoise(world.xy * 1.29 + world.z * vec2f(1.41, -1.63));
    let autumn = saturate(hue * 0.69 + broad * 0.27);
    var base = mix(vec3f(0.071, 0.170, 0.033), vec3f(0.385, 0.328, 0.055), autumn);
    base *= 0.69 + 0.50 * broad + 0.16 * max(normal.z, 0.0);
    let near = 1.0 - max(smoothstep(30.0, 88.0, distance), smoothstep(0.012, 0.12, worldPixel));
    if (near > 0.0) {
        let variation = surfaceNoise(world.xy * 6.7 + world.z * vec2f(8.3, -7.5));
        base *= 1.0 + (variation - 0.5) * near * 0.68;
        if (aux >= 1.0) {
            let central = max(0.0, 1.0 - 15.0 * abs(uv.x - 0.5));
            let pairs = abs(fract(uv.y * 6.3 - abs(uv.x - 0.5) * 1.71) - 0.5);
            let vein = max(central, (1.0 - smoothstep(0.046, 0.14, pairs)) * 0.43);
            base *= 1.0 + (vein * 0.28 - 0.25 * abs(uv.x - 0.5)) * near;
            if (aux >= 2.0) {
                base = mix(base, vec3f(0.30, 0.147, 0.031), 0.26 + grain * 0.42);
            }
        }
    }
    let translucence = mysteryFoliageBacklight(world, normal) *
        mix(0.63, 1.58, broad) * (1.0 - smoothstep(42.0, 100.0, distance));
    return StreetMaterial(base, normal, 0.67, base * vec3f(1.36, 1.11, 0.32) * translucence);
}

fn mysteryBark(world: vec3f, normal: vec3f, distance: f32, worldPixel: f32, grain: f32) -> StreetMaterial {
    let fade = 1.0 - max(smoothstep(20.0, 58.0, distance), smoothstep(0.015, 0.10, worldPixel));
    var base = vec3f(0.141, 0.109, 0.083) * (0.69 + 0.54 * grain);
    var n = normal;
    if (fade > 0.0) {
        let along = world.x * 6.3 + world.y * 7.6;
        let bend = surfaceNoise(vec2f(along * 0.24, world.z * 1.7)) - 0.5;
        let fissure = streetNoiseGradient(vec2f(along + bend * 1.21, world.z * 1.60));
        let lines = smoothstep(0.27, 0.68, fissure.x);
        base *= 1.0 + (0.41 * lines - 0.33) * fade;
        let chips = surfaceNoise(vec2f(along * 2.33 + world.z, world.z * 6.59));
        base += vec3f(0.063, 0.060, 0.045) * smoothstep(0.60, 0.81, chips) * fade;
        n = streetRelief(normal, vec3f(fissure.y * 0.26, fissure.y * 0.31, fissure.z * 0.06) * fade);
    }
    return StreetMaterial(base, n, 0.91, vec3f(0));
}

fn mysteryVehiclePaint(style: u32, normal: vec3f, grain: f32) -> StreetMaterial {
    if (style == 8u) {
        return StreetMaterial(vec3f(0.24, 0.019, 0.012), normal, 0.24, vec3f(0.035, 0.004, 0.002));
    }
    if (style == 9u) {
        return StreetMaterial(vec3f(0.44, 0.45, 0.42), normal, 0.17, vec3f(0.065, 0.068, 0.066));
    }
    if (style == 10u) {
        return StreetMaterial(vec3f(0.43, 0.43, 0.35), normal, 0.69, vec3f(0));
    }
    let colors = array<vec3f, 8>(
        vec3f(0.069, 0.091, 0.103), vec3f(0.230, 0.211, 0.179),
        vec3f(0.445, 0.457, 0.455), vec3f(0.202, 0.037, 0.028),
        vec3f(0.101, 0.139, 0.159), vec3f(0.063, 0.100, 0.081),
        vec3f(0.068, 0.072, 0.076), vec3f(0.404, 0.415, 0.424));
    let pigment = colors[style % 8u] * (0.90 + 0.17 * grain);
    let silver = style == 2u || style == 7u;
    let roughness = select(0.22, 0.181, silver) + (1.0 - grain) * 0.045;
    return StreetMaterial(pigment, normal, roughness, vec3f(0));
}

fn mysteryStreetMaterial(kind: u32, style: u32, aux: f32, paving: bool, world: vec3f, uv: vec2f,
    normal: vec3f, _eye: vec3f, distance: f32, worldPixel: f32, zone: f32, grain: f32) -> StreetMaterial {
    switch kind {
        case 0u: { return mysteryAsphalt(world, normal, distance, worldPixel, zone, grain); }
        case 3u: { return mysteryConcrete(style, paving, world, normal, distance, worldPixel, grain); }
        case 7u: { return mysteryFoliage(style, aux, world, uv, normal, distance, worldPixel, grain); }
        case 8u: { return mysteryBark(world, normal, distance, worldPixel, grain); }
        case 9u: { return mysteryVehiclePaint(style, normal, grain); }
        case 12u: {
            return StreetMaterial(vec3f(0.033, 0.033, 0.031) * (0.83 + 0.39 * grain), normal, 0.78, vec3f(0));
        }
        default: { return StreetMaterial(vec3f(0.17), normal, 0.76, vec3f(0)); }
    }
}
