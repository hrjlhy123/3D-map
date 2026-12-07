@group(2) @binding(0) var pavingMap: texture_2d<f32>;
@group(2) @binding(1) var pavingSampler: sampler;

// The ray is a UV displacement per unit of normalized slab depth.
// A relaxed cone permits one entry into the surface. Keep the last
// outside point and refine the crossing without searching past the
// final cone step, even when the iteration budget runs out.
fn pavingIntersection(uv: vec2f, ray: vec2f, lod: f32, tier: f32) -> vec2f {
    let slope = length(ray);
    var low = 0.;
    var high = 0.;
    let steps = u32(3. + 2. * tier);
    for (var i = 0u; i < steps; i++) {
        let sampleRG = textureSampleLevel(pavingMap, pavingSampler, uv + ray * high, lod).rg;
        let gap = sampleRG.r - high;
        if (gap <= 0.) { break; }
        if (gap < .003) { return uv + ray * high; }
        let cone = .125 * sampleRG.g;
        low = high;
        high += gap * cone / (cone + slope);
    }
    let refinements = select(2u, 4u, tier >= 2.);
    for (var i = 0u; i < refinements; i++) {
        let mid = .5 * (low + high);
        let depth = textureSampleLevel(pavingMap, pavingSampler, uv + ray * mid, lod).r;
        if (depth > mid) { low = mid; } else { high = mid; }
    }
    return uv + ray * high;
}

// Use world-space derivatives from before the curb/top branch. Mip
// selection stays continuous across adjacent triangles and RCS hits.
fn pavingMaterial(world: vec3f, eye: vec3f, tier: f32, dx: vec2f, dy: vec2f) -> vec3f {
    let uv = world.xy / 1.28;
    let lod = .5 * log2(max(1., 10000. * max(dot(dx, dx), dot(dy, dy))));
    let view = eye - world;
    let dist = max(.01, length(view));
    let reach = 5. + 5. * tier;
    let relief = (1. - smoothstep(.5 * reach, reach, dist))
               * (1. - smoothstep(.65, 2.5, lod))
               * smoothstep(.05, .18, view.z / dist);
    var hit = uv;
    if (relief > .001) {
        let ray = -view.xy * (.018 / 1.28 * relief / max(view.z, .14 * dist));
        hit = pavingIntersection(uv, ray, lod, tier);
    }

    let tex = textureSampleLevel(pavingMap, pavingSampler, hit, lod);
    let normalXY = (tex.ba * 255. - 128.) / 127.;
    let rake = dot(normalXY, normalize(vec3f(-.7, -.55, .85)).xy);
    // A per-slab tint is continuous across the entire merged forecourt.
    // Hide it in the joints and when a slab becomes just a few pixels.
    let p = fract(floor(hit).xyx * vec3f(.1031, .1030, .0973));
    let q = p + dot(p, p.yzx + 33.33);
    let tint = fract((q.x + q.y) * q.z) - .5;
    let variation = tint * (1. - smoothstep(.2, .85, tex.r)) * (1. - smoothstep(4., 6., lod));
    let shade = .065 * variation + .29 * rake - .265 * tex.r;
    return vec3f(.699, .741, .792) + shade;
}
