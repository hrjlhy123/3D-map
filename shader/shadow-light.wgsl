// Patch centre in light-projected metres, half-width in metres, visibility.
@group(1) @binding(0) var<uniform> shadowPatch: vec4f;
@group(1) @binding(1) var shadowMap: texture_depth_2d;
@group(1) @binding(2) var shadowSampler: sampler_comparison;

// Follow the same sunlight as the building and facade shaders. A vertical
// pillar projects along +XY; points on one sun ray share the same coordinates.
fn shadowPlane(point: vec3f) -> vec2f {
    return point.xy + point.z * (vec2f(.7, .55) / .85);
}

fn shadowClipXY(projected: vec2f) -> vec2f {
    return (projected - shadowPatch.xy) / max(1., shadowPatch.z);
}

fn shadowCoverage(clip: vec2f) -> f32 {
    let edge = max(abs(clip.x), abs(clip.y));
    return shadowPatch.w * (1. - smoothstep(.75, .99, edge));
}

fn buildingShadow(point: vec3f) -> f32 {
    if (shadowPatch.w <= 0.) { return 0.; }
    let clip = shadowClipXY(shadowPlane(point));
    let coverage = shadowCoverage(clip);
    if (coverage <= 0.) { return 0.; }

    let uv = clip * vec2f(.5, -.5) + .5;
    let size = textureDimensions(shadowMap);
    // Raise the receiver towards the light by 55 cm to avoid sampling its
    // own surface. Each comparison tap also filters four adjacent texels.
    let refZ = 1. - (point.z + .55) / 96.;
    // Each resolution has one uniform filter budget for the entire draw.
    // The disabled tier returns above before any depth comparison.
    if (size.x <= 192u) {
        return coverage * (1. - textureSampleCompareLevel(shadowMap, shadowSampler, uv, refZ));
    }
    let texel = 1. / vec2f(size);
    if (size.x <= 320u) {
        let offset = texel * vec2f(.48, -.48);
        let pair = textureSampleCompareLevel(shadowMap, shadowSampler, uv - offset, refZ)
                 + textureSampleCompareLevel(shadowMap, shadowSampler, uv + offset, refZ);
        return coverage * (1. - pair * .5);
    }
    let lit = textureSampleCompareLevel(shadowMap, shadowSampler, uv + texel * vec2f(.00, -.78), refZ)
            + textureSampleCompareLevel(shadowMap, shadowSampler, uv + texel * vec2f(.68, .39), refZ)
            + textureSampleCompareLevel(shadowMap, shadowSampler, uv + texel * vec2f(-.68, .39), refZ);
    return coverage * (1. - lit / 3.);
}

// On a vertical receiver both the light UV and the test depth change with
// elevation. Filtering binary tests leaves a horizontal step every time a
// proxy wall crosses a texel. Reconstruct its slope before testing instead.
fn facadeShadow(point: vec3f, normal: vec3f, daylight: f32, invW: f32) -> f32 {
    if (shadowPatch.w <= 0. || daylight <= -.15) { return 0.; }
    let receiver = point + normal * 1.5;
    let strength = smoothstep(-.15, .42, daylight);
    let near = smoothstep(1. / 105., 1. / 75., invW);
    if (near <= 0. || abs(normal.z) > .7) { return strength * buildingShadow(receiver); }

    let clip = shadowClipXY(shadowPlane(receiver));
    let coverage = shadowCoverage(clip);
    if (coverage <= 0.) { return 0.; }
    let size = vec2f(textureDimensions(shadowMap));
    let xy = (clip * vec2f(.5, -.5) + .5) * size - .5;
    let p = vec2i(floor(xy));
    let f = fract(xy);
    let depths = vec4f(
        textureLoad(shadowMap, p, 0),
        textureLoad(shadowMap, p + vec2i(1, 0), 0),
        textureLoad(shadowMap, p + vec2i(0, 1), 0),
        textureLoad(shadowMap, p + vec2i(1, 1), 0)
    );
    // One light texel along the steeper of the two proxy faces. Limit the
    // influence of unrelated roofs or empty sky at a silhouette, keeping
    // the full linear range of a single sloping face around the threshold.
    let rise = (2. * shadowPatch.z / size.x) * (.85 / .55);
    let gap = clamp(((1. - depths) * 96. - (receiver.z + .55)) / rise,
                    vec4f(-1.75), vec4f(1.75));
    let rows = mix(gap.xz, gap.yw, f.x);
    let filtered = coverage * smoothstep(-.25, .75, mix(rows.x, rows.y, f.y));
    if (near >= 1.) { return strength * filtered; }
    return strength * mix(buildingShadow(receiver), filtered, near);
}
