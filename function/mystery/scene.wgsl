struct Scene {
    viewProjection: mat4x4f,
    inverseViewProjection: mat4x4f,
    lightProjection: mat4x4f,
    eyeTime: vec4f,
    sun: vec4f,
    options: vec4f,
    probe: vec4f,
    renderOptions: vec4f,
    effectOptions: vec4f,
    nearLightProjection: mat4x4f,
    cascade: vec4f,
    previousProbe: vec4f,
}
@group(0) @binding(0) var<uniform> scene: Scene;

struct Vertex {
    @location(0) position: vec3f,
    @location(1) normal: vec3f,
    @location(2) uv: vec2f,
    @location(3) material: vec4f,
}

struct Surface {
    @builtin(position) clip: vec4f,
    @location(0) world: vec3f,
    @location(1) normal: vec3f,
    @location(2) uv: vec2f,
    @location(3) @interpolate(flat) material: vec4f,
}

@vertex fn sceneVS(vertex: Vertex) -> Surface {
    var out: Surface;
    out.clip = scene.viewProjection * vec4f(vertex.position, 1.0);
    out.world = vertex.position;
    out.normal = vertex.normal;
    out.uv = vertex.uv;
    out.material = vertex.material;
    return out;
}

@vertex fn shadowVS(vertex: Vertex) -> @builtin(position) vec4f {
    return scene.lightProjection * vec4f(vertex.position, 1.0);
}

fn noiseHash(p: vec2f) -> f32 {
    let q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1099, 0.1013));
    let r = q + dot(q, q.yzx + 33.33);
    return fract((r.x + r.y) * r.z);
}

fn surfaceNoise(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let t = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(noiseHash(i), noiseHash(i + vec2f(1, 0)), t.x),
        mix(noiseHash(i + vec2f(0, 1)), noiseHash(i + vec2f(1, 1)), t.x), t.y
    );
}

fn boxShape(p: vec2f, center: vec2f, halfSize: vec2f, softness: f32) -> f32 {
    let d = max(abs(p.x - center.x) - halfSize.x, abs(p.y - center.y) - halfSize.y);
    return 1.0 - smoothstep(-softness, softness, d);
}

fn windowReflection(world: vec3f, eye: vec3f, normal: vec3f, seed: f32, coating: f32, roughness: f32) -> vec3f {
    let ripple = vec3f(sin(world.z * 2.1 + seed * 2.7), cos(world.z * 1.7 + seed), 0.0) * 0.004;
    let reflected = reflect(-eye, normalize(normal + ripple));
    let sky = mysterySkyColor(reflected) * smoothstep(-0.55, 0.18, reflected.z);
    let environment = sampleMysteryReflection(world, reflected, sky, roughness);
    return mix(environment, environment * vec3f(0.70, 0.86, 0.95), coating * 0.51);
}

fn wallPalette(kind: u32) -> vec3f {
    let tints = array<vec3f, 5>(
        vec3f(0.165, 0.218, 0.267),
        vec3f(0.30, 0.165, 0.120),
        vec3f(0.41, 0.374, 0.305),
        vec3f(0.215, 0.240, 0.246),
        vec3f(0.233, 0.150, 0.100));
    return tints[kind];
}

// Analytic room box with two foreground furnishing levels, all sampled inside one pane.
fn roomColor(uv: vec2f, eye: vec3f, seed: f32, lit: f32, dist: f32, storefront: bool) -> vec3f {
    let p = clamp(uv, vec2f(0.003), vec2f(0.997));
    let ray = vec3f(-eye.xy / max(eye.z, 0.30) * vec2f(0.46, 0.62), 1.0);
    let side = select(vec2f(0), vec2f(1), ray.xy > vec2f(0));
    let times = abs((side - p) / max(abs(ray.xy), vec2f(0.001)));
    let back = 0.80 + 0.38 * noiseHash(vec2f(seed, 19.0));
    let t = min(back, min(times.x, times.y));
    let q = p + ray.xy * t;
    let warmth = noiseHash(vec2f(seed, 9.0));
    let lamp = mix(vec3f(0.88, 0.91, 0.83), vec3f(1.00, 0.66, 0.35), warmth);
    var colour = lamp * (0.090 + 0.47 * lit);
    if (t < back) {
        colour *= select(select(0.73, 0.46, ray.y < 0.0), 0.59, times.x < times.y) * mix(1.0, 0.68, t / back);
    } else {
        colour *= 0.84 + 0.16 * smoothstep(0.0, 0.6, q.y);
        let art = boxShape(q, vec2f(0.23 + 0.34 * warmth, 0.57), vec2f(0.12, 0.13), 0.038);
        colour *= 1.0 - art * 0.34;
    }

    let focus = 1.0 - smoothstep(12.0, 125.0, dist);
    let offset = noiseHash(vec2f(seed, 13.0));
    let fixture = p + ray.xy * 0.40;
    if (t > 0.40) {
        let shelf = boxShape(fixture, vec2f(0.52 + 0.17 * offset, 0.23),
            vec2f(select(0.26, 0.39, storefront), 0.14 + 0.16 * warmth), mix(0.10, 0.020, focus));
        let trim = smoothstep(0.14, 0.29, abs(fract(fixture.y * 12.0) - 0.5));
        colour *= 1.0 - shelf * (0.51 + 0.18 * trim * focus);
        let lampShade = boxShape(fixture, vec2f(0.34 + 0.28 * offset, 0.72),
            vec2f(0.072, 0.035), 0.026);
        colour += lamp * lampShade * lit * (0.46 + 0.27 * focus);
    }
    let curtain = smoothstep(0.10, 0.23, p.x) * (1.0 - smoothstep(0.76, 0.94, p.x));
    return mix(colour * (0.56 + 0.10 * sin(p.x * 81.0)), colour, curtain);
}

@fragment fn sceneFS(in: Surface) -> @location(0) vec4f {
    let kind = u32(max(0.0, in.material.x));
    let style = u32(max(0.0, in.material.y));
    let family = style % 5u;
    let masonry = (style / 7u + family) % 5u;
    let toEye = scene.eyeTime.xyz - in.world;
    let dist = length(toEye);
    let eye = toEye / max(dist, 0.01);
    let pixelSize = max(length(dpdx(in.uv)), length(dpdy(in.uv)));
    let worldPixel = max(length(dpdx(in.world)), length(dpdy(in.world)));
    var normal = normalize(in.normal);
    let normalDx = dpdx(normal);
    let normalDy = dpdy(normal);
    let specularVariance = min(0.016, 0.29 * max(dot(normalDx, normalDx), dot(normalDy, normalDy)));
    if (kind == 7u && in.material.z > 0.5 && in.material.z < 1.5) {
        if (foliageCoverage(in.uv, in.material.y) < 0.5) { discard; }
        normal = select(-normal, normal, dot(normal, eye) >= 0.0);
    }
    var n = normal;
    let face = max(dot(eye, n), 0.0);
    let tangent = vec3f(-n.y, n.x, 0);
    let localEye = vec3f(dot(eye, tangent), eye.z, face);
    let nearby = 1.0 - smoothstep(23.0, 190.0, dist);
    let zone = surfaceNoise(in.world.xy * 0.003);
    let largeGrain = surfaceNoise(in.world.xy * 0.31 + in.world.z);
    var base = vec3f(0.17);
    var roughness = 0.76;
    var metallic = 0.0;
    var screenReflectance = 0.0;
    var screenRoughness = 3u;
    var coat = vec2f(0.0);
    var microVisibility = 1.0;
    var emissive = vec3f(0);

    switch kind {
        case 0u, 3u, 7u, 8u, 9u, 12u: {
            let material = mysteryStreetMaterial(kind, style, in.material.z, in.material.w == 0.0,
                in.world, in.uv, normal, eye, dist, worldPixel, zone, largeGrain);
            base = material.base;
            n = material.normal;
            roughness = material.roughness;
            emissive = material.emissive;
            if (kind == 9u && style < 8u) {
                let finishes = array<f32, 8>(0.46, 0.57, 0.69, 0.31, 0.55, 0.40, 0.14, 0.63);
                metallic = finishes[style];
                if (in.material.z > 1.5 && dist < 32.0) {
                    let side = min(in.uv.x, 1.0 - in.uv.x);
                    let station = in.uv.y;
                    let aa = clamp(pixelSize, 0.0016, 0.008);
                    let endLean = (side - 0.16) * 0.18;
                    let separation = min(abs(station - 0.48),
                        min(abs(station - 0.207 - endLean), abs(station - 0.784 + endLean)));
                    let groove = 1.0 - smoothstep(0.001, aa + 0.001, separation);
                    let doorHeight = smoothstep(0.038, 0.075, side) * (1.0 - smoothstep(0.28, 0.308, side));
                    let betweenWheels = smoothstep(0.21, 0.23, station) * (1.0 - smoothstep(0.76, 0.78, station));
                    let skirt = (1.0 - smoothstep(0.002, 0.014, abs(side - 0.079))) * betweenWheels;
                    base *= 1.0 - 0.42 * groove * doorHeight - 0.15 * skirt;
                    roughness += 0.14 * groove * doorHeight;
                }
                coat = mysteryVehicleCoat(roughness, style);
                coat.y = filteredGlossRoughness(coat.y, specularVariance);
                coat.x *= 1.0 - smoothstep(63.0, 135.0, dist);
                let ssrFit = 1.0 - smoothstep(0.145, 0.33, coat.y) * 0.68;
                screenReflectance = mysteryClearcoatReflectance(face, coat.x, coat.y) * ssrFit;
                screenRoughness = 1u;
            }
            if (kind == 0u && roughness < 0.725) {
                screenReflectance = (1.0 - smoothstep(0.53, 0.725, roughness)) *
                    mix(0.045, 0.18, pow(1.0 - face, 2.0));
                screenRoughness = select(2u, 3u, roughness > 0.53);
            }
        }
        case 1u: {
            let facadeUv = in.uv;
            let height = max(2.4, abs(in.material.z));
            let floorCount = max(1.0, round(height / 3.3));
            let story = facadeUv.y * floorCount / height;
            let pitch = array<f32, 5>(2.7, 3.1, 3.6, 2.4, 4.2)[family];
            let halfWidths = array<f32, 5>(0.29, 0.31, 0.34, 0.27, 0.37);
            let column = facadeUv.x / pitch + 0.5;
            let cell = fract(vec2f(column, story));
            let storefront = in.material.z < 0.0 && story < 1.0;
            let halfW = select(halfWidths[family], 0.43, storefront);
            let low = select(0.30, 0.10, storefront);
            let high = select(0.82, 0.87, storefront);
            let size = vec2f(halfW, (high - low) * 0.5);
            let center = vec2f(0.5, (low + high) * 0.5);
            let fade = (1.0 - smoothstep(0.26, 0.95, pixelSize)) * (1.0 - smoothstep(320.0, 660.0, dist));
            let aa = clamp(pixelSize * 0.28, 0.007, 0.17);
            let opening = boxShape(cell, center, size, aa) * fade;
            let trim = boxShape(cell, center, size + vec2f(0.035, 0.026), aa) * fade;
            let glass = boxShape(cell, center, size - vec2f(0.026, 0.023), aa) * fade;
            let uv = in.world.xy + in.world.z * 0.271;
            let materialNoise = surfaceNoise(uv * 1.2);
            base = wallPalette(masonry) * (0.76 + 0.21 * materialNoise + 0.22 * largeGrain);
            if (in.material.z < 0.0) {
                let plinth = 1.0 - smoothstep(0.82, 0.985, story);
                base = mix(base, base * 0.61 + vec3f(0.19, 0.17, 0.14), plinth * 0.67);
            }
            let stone = masonry == 2u || masonry == 3u;
            let wallSize = select(vec2f(0.25, 0.078), vec2f(0.56, 0.29), stone);
            let profile = MasonryProfile(wallSize, select(0.0032, 0.0049, stone),
                select(0.0145, 0.0218, stone), select(0.0175, 0.026, stone));
            let masonryLod = (1.0 - smoothstep(wallSize.y * 0.30, wallSize.y * 0.91, pixelSize)) *
                (1.0 - smoothstep(49.0, 90.0, dist));
            if (masonryLod > 0.001 && opening < 0.995) {
                var p = facadeUv + vec2f(f32(style) * 0.13, 0);
                if (stone) {
                    p += sin(p.yx * vec2f(21.0, 7.7) + f32(style)) * vec2f(0.0021, 0.0018);
                }
                let pomDistance = select(21.0, 31.0, scene.options.y > 1.5);
                let pomFade = (1.0 - smoothstep(pomDistance * 0.48, pomDistance, dist)) *
                    (1.0 - smoothstep(profile.bevel * 0.53, wallSize.y * 0.42, pixelSize)) * (1.0 - opening);
                let usePom = scene.cascade.z > 0.5 && scene.options.y >= 1.0 && pomFade > 0.02;
                if (usePom) {
                    p = mysteryMasonryPOM(p, localEye, profile, pomFade);
                }
                let depth = masonryDepth(p, profile);
                let variation = 0.79 + 0.35 * noiseHash(floor(masonryCell(p, profile.size)));
                let mortar = mix(vec3f(0.155, 0.145, 0.130), wallPalette(masonry), 0.16);
                let block = mix(base * variation, mortar * (1.0 - depth * 0.32), depth * 0.84);
                base = mix(base, block, masonryLod);

                let detail = mysteryBrickDetail(p, pixelSize, dist, depth);
                let normalFade = masonryLod * (1.0 - opening);
                let relief = masonryBevelSlope(p, profile, pixelSize) * 0.47 + detail.xy;
                base *= mix(1.0, detail.z, normalFade);
                roughness = mix(roughness, clamp(select(0.672, 0.74, stone) + detail.w + depth * 0.116, 0.56, 0.96), normalFade);
                n = normalize(n + (tangent * relief.x + vec3f(0, 0, relief.y)) * normalFade);
                let sunFacing = dot(scene.sun.xyz, normal);
                if (usePom && depth > 0.21 && sunFacing > 0.02) {
                    let localSun = vec3f(dot(scene.sun.xyz, tangent), scene.sun.z, sunFacing);
                    microVisibility = masonrySunVisibility(p, localSun, depth, profile, pomFade);
                }
            }
            let sillWeather = smoothstep(0.12, low, cell.y) * (1.0 - smoothstep(low, low + 0.05, cell.y));
            let runoff = surfaceNoise(vec2f(facadeUv.x * 4.63, facadeUv.y * 0.54) + f32(style) * 0.014);
            base *= 1.0 - sillWeather * 0.32 * fade * smoothstep(0.37, 0.73, runoff);
            base = mix(base, base * 1.34 + vec3f(0.040), trim);
            base = mix(base, vec3f(0.054, 0.062, 0.061), opening);
            if (glass > 0.001) {
                let roomUv = (cell - center + size) / (2.0 * size);
                let seed = floor(64.0 * noiseHash(vec2f(floor(column) + f32(style), floor(story))));
                let lit = select(0.0, 1.0, noiseHash(vec2f(seed, f32(style))) < 0.30 + 0.45 * zone);
                let coating = noiseHash(vec2f(f32(style), 0.21));
                let reflectWeight = clamp(select(0.21, 0.14, storefront) + 0.29 * coating +
                    pow(1.0 - face, 4.0) * 0.71, 0.14, 0.97);
                let glassRoughness = filteredGlossRoughness(mix(0.066, 0.103, coating), specularVariance);
                let reflection = windowReflection(in.world, eye, normal, seed, coating, glassRoughness);
                let divider = 1.0 - smoothstep(0.009, 0.019 + aa, abs(cell.x - 0.5));
                let crossBar = (1.0 - smoothstep(0.007, 0.018 + aa, abs(cell.y - mix(low, high, 0.71)))) *
                    select(0.0, 1.0, family == 0u || family == 1u || storefront);
                let pane = glass * (1.0 - max(divider, crossBar) * 0.93);
                screenReflectance = reflectWeight * pane * (1.0 - smoothstep(0.105, 0.27, glassRoughness) * 0.63);
                screenRoughness = 0u;
                let room = roomColor(roomUv, localEye, seed, max(lit, select(0.0, 0.78, storefront)), dist, storefront);
                let edgeRoom = min(min(roomUv.x, 1.0 - roomUv.x), min(roomUv.y, 1.0 - roomUv.y));
                let reveal = mix(0.58, 1.0, smoothstep(0.014, 0.075, edgeRoom));
                emissive = mix(room * reveal * (0.75 + 0.25 * nearby), reflection, reflectWeight) * pane;
                base *= 1.0 - pane * 0.94;
                roughness = mix(roughness, 0.38, pane);
            }
            base *= mix(0.84, 1.0, smoothstep(0.0, 2.3, facadeUv.y));
        }
        case 2u: {
            let p = in.world.xy;
            let seams = smoothstep(0.477, 0.495, abs(fract(p.x * 0.62) - 0.5)) * nearby;
            base = mix(vec3f(0.15, 0.162, 0.167), vec3f(0.36, 0.33, 0.29), noiseHash(vec2f(f32(style), 8.0)));
            base *= 0.82 + 0.30 * largeGrain + 0.14 * surfaceNoise(p * 0.09) - 0.09 * seams;
        }
        case 4u: {
            let patina = surfaceNoise(in.uv * vec2f(3.0, 14.0) + 0.18 * in.world.xy);
            base = mix(vec3f(0.084, 0.21, 0.174), vec3f(0.23, 0.116, 0.061), smoothstep(0.44, 0.70, patina) * 0.71);
            roughness = 0.56;
            metallic = 0.30;
        }
        case 5u: {
            base = vec3f(0.090, 0.126, 0.139);
            let reflected = reflect(-eye, n);
            let sky = mysterySkyColor(reflected) * smoothstep(-0.55, 0.18, reflected.z);
            let glassRoughness = filteredGlossRoughness(0.073, specularVariance);
            let glassReflection = mix(0.19, 0.64, pow(1.0 - face, 3.0));
            emissive = sampleMysteryReflection(in.world, reflected, sky, glassRoughness) * glassReflection;
            screenReflectance = glassReflection * (1.0 - smoothstep(0.105, 0.27, glassRoughness) * 0.63);
            screenRoughness = 0u;
            roughness = 0.20;
            if (in.material.w == 0.0) {
                let edge = min(min(in.uv.x, 1.0 - in.uv.x), min(in.uv.y, 1.0 - in.uv.y));
                let pillar = select(1.0, smoothstep(0.027, 0.043, abs(in.uv.x - 0.52)), style == 2u && in.material.z < .5);
                let glazing = smoothstep(0.025, 0.064, edge) * pillar;
                base = mix(vec3f(0.035, 0.040, 0.043), base * 0.19, glazing);
                emissive *= glazing * 1.06;
                screenReflectance *= glazing;
            }
        }
        case 6u: {
            base = vec3f(0.073, 0.089, 0.090) * (0.84 + 0.28 * largeGrain);
            if (style == 2u) { base *= 1.9; }
            roughness = 0.45;
            metallic = select(0.16, 0.67, style == 2u);
        }
        case 10u: { base = mix(vec3f(0.48, 0.47, 0.40), vec3f(0.46, 0.31, 0.07), f32(style % 2u)); }
        case 11u: { base = vec3f(0.125, 0.097, 0.064) * (0.65 + 0.61 * largeGrain); }
        default: {}
    }

    // Outlines stay recognisable in the AI selection tint.
    if (in.material.w > 0.0 && in.material.w == scene.options.z) {
        base = mix(base, vec3f(0.71, 0.36, 0.13), 0.36);
    }
    // Use the contact map as a fallback rather than masking the same indirect light twice.
    var occlusion = 1.0;
    if (scene.renderOptions.x < 0.5) {
        occlusion = mysteryAmbientOcclusion(in.world, normal);
    }
    roughness = filteredGlossRoughness(roughness, specularVariance);
    let shaded = mysterySurfaceLighting(in.world, normal, n, base, roughness, metallic, occlusion, coat, microVisibility);
    let emitted = emissive * (1.0 - smoothstep(200.0, 1800.0, dist));
    let aoWeight = shaded.w * (1.0 - clamp(dot(emitted, vec3f(0.5)), 0.0, 0.76));
    let reflective = select(0.0, screenReflectance, scene.effectOptions.y > 0.5);
    return vec4f(shaded.rgb + emitted, packScreenMaterial(aoWeight, reflective, screenRoughness));
}
