// XYZ is the camera in local metres. W is the independent relief tier.
@group(2) @binding(0) var<uniform> surfaceEye: vec4f;
@group(2) @binding(1) var surfaceSampler: sampler;
@group(2) @binding(2) var wallMaps: texture_2d_array<f32>;
@group(2) @binding(3) var wallDetail: texture_2d<f32>;

// Evaluate derivatives on the undisplaced plane, before the ray search
// diverges. This avoids shimmering mips along relief silhouettes.
fn surfaceLod(dx: vec2f, dy: vec2f, size: f32) -> f32 {
    return .5 * log2(max(1., max(dot(dx, dx), dot(dy, dy)) * size * size));
}

// Scale and align the same fine relief field with each cladding family.
// The incommensurate repeats keep marks from recurring on every brick.
fn wallGrain(hit: vec2f, dx: vec2f, dy: vec2f, layer: i32, sun: vec2f, depth: f32) -> f32 {
    let family = layer / 4;
    let profile = array<vec3f, 8>(
        vec3f(.47,.47,.31), vec3f(.33,.33,.42), vec3f(.42,.42,.28), vec3f(.11,.62,.23),
        vec3f(.86,.15,.14), vec3f(.55,.55,.12), vec3f(.61,.09,.28), vec3f(.38,.38,.37)
    )[family];
    let uv = hit * profile.xy + fract(vec2f(.347, .751) * f32(layer));
    let lod = surfaceLod(dx * profile.xy, dy * profile.xy, 4096.);
    if (lod >= 6.) { return 0.; }
    let grain = textureSampleLevel(wallDetail, surfaceSampler, uv, lod).r;
    // Compare heights along the projected sun vector at the footprint of
    // one filtered texel. Recessed joints retain their smoother finish.
    let offset = sun * (exp2(lod) / 4096.);
    let facing = textureSampleLevel(wallDetail, surfaceSampler, uv + offset, lod).r;
    let contrast = (grain - .5) + .7 * (grain - facing);
    let weight = (1. - smoothstep(4., 6., lod)) * (1. - .52 * smoothstep(.48, .88, depth));
    return contrast * profile.z * weight;
}

// March into the wall, then interpolate the signed gaps on either side of
// the first crossing. All taps stay in a single repeatable material layer.
fn wallIntersection(uv: vec2f, ray: vec2f, layer: i32, lod: f32, steps: u32) -> vec2f {
    let stride = 1. / f32(steps);
    var gap = textureSampleLevel(wallMaps, surfaceSampler, uv, layer, lod).r;
    for (var i = 1u; i <= steps; i++) {
        let z = f32(i) * stride;
        let next = textureSampleLevel(wallMaps, surfaceSampler, uv + ray * z, layer, lod).r - z;
        if (next <= 0.) {
            return uv + ray * (z + stride * next / max(.00001, gap - next));
        }
        gap = next;
    }
    return uv + ray;
}

fn wallRelief(point: vec3f, n: vec3f, wallU: f32, layer: i32) -> f32 {
    if (surfaceEye.z >= 165.) { return 1.; }
    let tangent = vec2f(-n.y, n.x);
    // Match both ends of every shared edge, even when its tangent changes.
    let uv = vec2f(wallU, point.z / 2.4);
    let dx = dpdx(uv);
    let dy = dpdy(uv);
    let lod = surfaceLod(dx, dy, 128.);
    let toEye = surfaceEye.xyz - point;
    let distanceM = length(toEye);
    if (abs(n.z) > .5 || distanceM >= 105. || lod >= 5.) { return 1.; }

    let view = toEye / max(distanceM, .001);
    let facing = max(0., dot(view, n));
    let tier = surfaceEye.w;
    let reach = 10. + 13. * tier;
    let relief = (1. - smoothstep(reach * .55, reach, distanceM))
               * (1. - smoothstep(.6, 2.4, lod)) * smoothstep(.045, .22, facing);
    var hit = uv;
    if (tier > 0. && relief > .001 && facing < .9999) {
        let ray = -vec2f(dot(view.xy, tangent), view.z) * (.03 / 2.4 * relief / max(.18, facing));
        let steps = u32(2. + 2. * tier + (1. - facing) * (2. + 1.5 * tier));
        hit = wallIntersection(uv, ray, layer, lod, steps);
    }
    let tex = textureSampleLevel(wallMaps, surfaceSampler, hit, layer, lod);
    let slope = (tex.ba * 255. - 128.) / 127.;
    let light = normalize(vec3f(-.7, -.55, .85));
    let sun = vec2f(dot(light.xy, tangent), light.z);
    let rake = dot(slope, sun);
    let cavity = smoothstep(.4, .9, tex.r);
    var shade = tex.g * (255. / 128.) + .52 * rake - .085 * cavity;
    let detailReach = select(20., 33., tier >= 3.);
    if (tier >= 2. && distanceM < detailReach) {
        let fade = 1. - smoothstep(detailReach * .55, detailReach, distanceM);
        shade += fade * wallGrain(hit, dx, dy, layer, sun, tex.r);
    }
    let visibility = (1. - smoothstep(50., 105., distanceM)) * (1. - smoothstep(3., 5., lod));
    return mix(1., clamp(shade, .56, 1.32), visibility);
}
