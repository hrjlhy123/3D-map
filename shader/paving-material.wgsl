@group(2) @binding(0) var pavingMap: texture_2d<f32>;
@group(2) @binding(1) var pavingSampler: sampler;
@group(2) @binding(3) var concreteMap: texture_2d<f32>;

const SLAB_PITCH = 1.28;
const SLAB_RELIEF = .028;
const PAVING_LIGHT = vec3f(-.53, -.42, .736);

// Allow up to 3:1 anisotropy so oblique tiles keep their joint across the
// narrower, well-sampled direction. Bound the ratio to suppress shimmer.
fn concreteLod(dx: vec2f, dy: vec2f, texelsPerMetre: f32) -> f32 {
    let major = max(dot(dx, dx), dot(dy, dy));
    let area = dx.x * dy.y - dx.y * dy.x;
    let minor = area * area / max(major, 1e-8);
    return .5 * log2(max(1., max(minor, major / 9.) * texelsPerMetre * texelsPerMetre));
}

// The ray is UV displacement per unit of normalized slab depth. Refine
// only after crossing the height field, otherwise both endpoints are outside.
fn pavingIntersection(uv: vec2f, ray: vec2f, lod: f32, tier: f32) -> vec2f {
    let slope = length(ray);
    var outside = 0.;
    var depth = 0.;
    let steps = u32(4. + 2. * tier);
    for (var i = 0u; i < steps; i++) {
        let sampleRG = textureSampleLevel(pavingMap, pavingSampler, uv + ray * depth, lod).rg;
        let gap = sampleRG.r - depth;
        if (gap <= 0.) {
            var inside = depth;
            let refinements = select(2u, 3u, tier >= 2.);
            for (var j = 0u; j < refinements; j++) {
                let mid = .5 * (outside + inside);
                let slab = textureSampleLevel(pavingMap, pavingSampler, uv + ray * mid, lod).r;
                if (slab > mid) { outside = mid; } else { inside = mid; }
            }
            return uv + ray * (.5 * (outside + inside));
        }
        if (gap < .003) { return uv + ray * depth; }
        let cone = .125 * sampleRG.g;
        outside = depth;
        depth += gap * cone / max(.0001, cone + slope);
    }
    return uv + ray * outside;
}

fn concreteGrain(point: vec2f, dx: vec2f, dy: vec2f) -> f32 {
    let coarse = concreteLod(dx, dy, 94.);
    if (coarse >= 6.) { return 0.; }
    let uv = vec2f(.8 * point.x - .6 * point.y, .6 * point.x + .8 * point.y) / 1.36;
    let mottling = textureSampleLevel(concreteMap, pavingSampler, uv, coarse).r - .5;
    var grit = 0.;
    if (coarse < 3.25) {
        grit = (textureSampleLevel(concreteMap, pavingSampler, uv.yx * 2.73, coarse + 1.45).r - .5)
             * (1. - smoothstep(2., 3.25, coarse));
    }
    return (.19 * mottling + .13 * grit) * (1. - smoothstep(4., 6., coarse));
}

// A short light ray masks the floor of the grout where the lip blocks
// direct light. Ambient light remains in the joint on overcast streets.
fn jointShadow(hit: vec2f, depth: f32, lod: f32) -> f32 {
    let ray = PAVING_LIGHT.xy * (SLAB_RELIEF / (SLAB_PITCH * PAVING_LIGHT.z));
    let tapA = textureSampleLevel(pavingMap, pavingSampler, hit + ray * .23, lod).r;
    let tapB = textureSampleLevel(pavingMap, pavingSampler, hit + ray * .52, lod).r;
    return smoothstep(.04, .24, max(depth - .23 - tapA, depth - .52 - tapB));
}

// Use world-space derivatives from before the curb/top branch. Mip
// selection stays continuous across adjacent triangles and RCS hits.
fn pavingMaterial(world: vec3f, eye: vec3f, tier: f32, dx: vec2f, dy: vec2f) -> vec3f {
    let uv = world.xy / SLAB_PITCH;
    let lod = concreteLod(dx, dy, 128. / SLAB_PITCH);
    let view = eye - world;
    let dist = max(.01, length(view));
    let reach = 18. + 5. * tier;
    let relief = (1. - smoothstep(.72 * reach, reach, dist))
               * (1. - smoothstep(2.5, 4., lod))
               * smoothstep(.02, .095, view.z / dist);
    var hit = uv;
    if (relief > .001) {
        let ray = -view.xy * (SLAB_RELIEF / SLAB_PITCH * relief / max(view.z, .105 * dist));
        hit = pavingIntersection(uv, ray, lod, tier);
    }

    let tex = textureSampleLevel(pavingMap, pavingSampler, hit, lod);
    let normalXY = (tex.ba * 255. - 128.) / 127.;
    let normalZ = sqrt(max(0., 1. - dot(normalXY, normalXY)));
    let diffuse = max(0., dot(vec3f(normalXY, normalZ), PAVING_LIGHT));
    let joint = smoothstep(.14, .78, tex.r);
    var occlusion = 0.;
    if (tex.r > .28 && relief > .2 && tier >= 1.) {
        occlusion = jointShadow(hit, tex.r, lod) * relief;
    }
    // Tint whole slabs independently. Pull the variation down in the grout.
    let p = fract(floor(hit).xyx * vec3f(.1031, .1030, .0973));
    let q = p + dot(p, p.yzx + 33.33);
    let tint = (fract((q.x + q.y) * q.z) - .5) * (1. - smoothstep(4., 6., lod));
    let grain = concreteGrain(hit * SLAB_PITCH, dx, dy);
    let slab = vec3f(.68, .715, .754) + tint * vec3f(.095, .071, .050) + grain;
    let albedo = mix(slab, vec3f(.39, .417, .444) + .35 * grain, .78 * joint);
    return albedo * (.73 + .37 * diffuse * (1. - .77 * occlusion));
}
