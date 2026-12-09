@group(3) @binding(0) var mysteryPostDepth: texture_depth_2d;
@group(3) @binding(1) var mysteryPostHdr: texture_2d<f32>;
@group(3) @binding(2) var mysteryPostAo: texture_2d<f32>;
@group(3) @binding(3) var mysteryPostSsgi: texture_2d<f32>;
@group(3) @binding(4) var mysteryPostSsr: texture_2d<f32>;

@vertex fn postVS(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    let points = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
    return vec4f(points[i], 0, 1);
}

const aoDirections = array<vec2f, 12>(
    vec2f(0.36, 0.03), vec2f(-0.36, -0.03),
    vec2f(0.37, 0.68), vec2f(-0.37, -0.68),
    vec2f(0.42, -0.78), vec2f(-0.42, 0.78),
    vec2f(0.08, 0.56), vec2f(-0.08, -0.56),
    vec2f(0.88, 0.35), vec2f(-0.88, -0.35),
    vec2f(0.58, -0.29), vec2f(-0.58, 0.29)
);

fn postWorld(pixel: vec2i, depth: f32, size: vec2i) -> vec3f {
    let uv = (vec2f(pixel) + 0.5) / vec2f(size);
    let clip = vec4f(uv * vec2f(2, -2) + vec2f(-1, 1), depth, 1);
    let position = scene.inverseViewProjection * clip;
    return position.xyz / max(0.000001, position.w);
}

// Only the depth column and translation contribute to homogeneous W for
// the renderer's perspective camera. Divide to recover positive view distance.
fn postViewDistance(depth: f32) -> f32 {
    let inverseDistance = scene.inverseViewProjection[2].w * depth + scene.inverseViewProjection[3].w;
    return 1.0 / max(0.000001, inverseDistance);
}

fn postDepth(pixel: vec2i, size: vec2i) -> f32 {
    return textureLoad(mysteryPostDepth, clamp(pixel, vec2i(0), size - 1), 0);
}

// Keep fine depth changes from unrelated foreground geometry out of the normal.
fn postTangent(pixel: vec2i, step: vec2i, depth: f32, point: vec3f, size: vec2i) -> vec3f {
    let left = max(vec2i(0), pixel - step);
    let right = min(size - 1, pixel + step);
    let a = postDepth(left, size);
    let b = postDepth(right, size);
    if (all(left == pixel) || (any(right != pixel) && abs(a - depth) >= abs(b - depth))) {
        return postWorld(right, b, size) - point;
    }
    return point - postWorld(left, a, size);
}

fn aoDepthPixel(pixel: vec2i, depthSize: vec2i) -> vec2i {
    return min(pixel * 2 + 1, depthSize - 1);
}

@fragment fn ssaoFS(@builtin(position) fragment: vec4f) -> @location(0) f32 {
    let depthSize = vec2i(textureDimensions(mysteryPostDepth));
    let pixel = aoDepthPixel(vec2i(fragment.xy), depthSize);
    let depth = postDepth(pixel, depthSize);
    let distanceToCamera = postViewDistance(depth);
    let visible = 1.0 - smoothstep(33.0, 63.0, distanceToCamera);
    if (depth >= 1.0 || visible <= 0.0) {
        return 1.0;
    }

    let world = postWorld(pixel, depth, depthSize);
    let towardEye = normalize(scene.eyeTime.xyz - world);
    let dx = postTangent(pixel, vec2i(1, 0), depth, world, depthSize);
    let dy = postTangent(pixel, vec2i(0, 1), depth, world, depthSize);
    let crossNormal = cross(dx, dy);
    let normalLength = length(crossNormal);
    if (normalLength < 0.0000001) {
        return 1.0;
    }
    let normal = (crossNormal / normalLength) * select(-1.0, 1.0, dot(crossNormal, towardEye) >= 0.0);

    let focalY = length(vec3f(scene.viewProjection[0].y, scene.viewProjection[1].y, scene.viewProjection[2].y));
    let radius = mix(0.93, 1.42, smoothstep(5.0, 37.0, distanceToCamera));
    let screenRadius = clamp(radius * focalY * f32(depthSize.y) * 0.5 / distanceToCamera, 3.0, 56.0);
    let rays = select(6u, 12u, scene.options.y > 1.5);
    // Rotate a symmetric kernel on a fixed 2-by-2 pattern. No temporal state
    // is required, and the upsample weights average the patterns on a plane.
    let subset = (i32(fragment.x) & 1) + 2 * (i32(fragment.y) & 1);
    let rotation = array<vec2f, 4>(
        vec2f(1, 0), vec2f(0.866025, 0.5), vec2f(0.965926, -0.258819), vec2f(0.707107, 0.707107)
    )[subset];
    var sum = 0.0;
    for (var i = 0u; i < rays; i += 1u) {
        let direction = aoDirections[i];
        let turned = vec2f(dot(direction, rotation * vec2f(1, -1)), dot(direction, rotation.yx));
        let samplePixel = pixel + vec2i(round(turned * screenRadius));
        if (any(samplePixel < vec2i(0)) || any(samplePixel >= depthSize)) {
            continue;
        }
        let sampleDepth = postDepth(samplePixel, depthSize);
        if (sampleDepth >= 1.0) {
            continue;
        }
        let difference = postWorld(samplePixel, sampleDepth, depthSize) - world;
        let distanceSquared = dot(difference, difference);
        let influence = max(0.0, 1.0 - distanceSquared / (radius * radius));
        let horizon = saturate((dot(normal, difference) - 0.035) * inverseSqrt(max(0.003, distanceSquared)));
        sum += horizon * influence * influence;
    }
    return 1.0 - min(0.72, sum * (3.8 / f32(rays))) * visible;
}

struct ScreenLighting {
    ao: f32,
    diffuse: vec3f,
    specular: vec3f,
}

fn upsampleScreenLighting(pixel: vec2i, centerDistance: f32, depthSize: vec2i, reflectance: ScreenMaterial, useSSR: bool) -> ScreenLighting {
    let halfSize = (depthSize + 1) / 2;
    // The half-size sample at index N comes from full-size pixel 2N+1.
    let half = (vec2f(pixel) - 1.0) * 0.5;
    let origin = vec2i(floor(half));
    let fraction = fract(half);
    let wx = 0.12 + 0.76 * vec2f(1.0 - fraction.x, fraction.x);
    let wy = 0.12 + 0.76 * vec2f(1.0 - fraction.y, fraction.y);
    var total = 0.0;
    var weightedAo = 0.0;
    var diffuse = vec3f(0);
    var diffuseWeight = 0.0;
    var specular = vec3f(0);
    var specularWeight = 0.0;
    for (var y = 0; y < 2; y += 1) {
        for (var x = 0; x < 2; x += 1) {
            let samplePixel = clamp(origin + vec2i(x, y), vec2i(0), halfSize - 1);
            let depth = postDepth(aoDepthPixel(samplePixel, depthSize), depthSize);
            if (depth >= 1.0) {
                continue;
            }
            let difference = abs(postViewDistance(depth) - centerDistance);
            let width = 0.18 + centerDistance * 0.006;
            let weight = wx[x] * wy[y] * exp2(-difference * 4.0 / width);
            if (scene.renderOptions.x > 0.5) {
                weightedAo += textureLoad(mysteryPostAo, samplePixel, 0).r * weight;
            }
            if (scene.effectOptions.x > 0.5) {
                diffuse += textureLoad(mysteryPostSsgi, samplePixel, 0).rgb * weight;
                diffuseWeight += weight;
            }
            if (useSSR) {
                let source = screenMaterial(textureLoad(mysteryPostHdr, aoDepthPixel(samplePixel, depthSize), 0).a);
                if (source.reflectance > 0.0 && source.roughness == reflectance.roughness) {
                    let ratio = clamp(reflectance.reflectance / max(source.reflectance, 0.0375), 0.0, 1.5);
                    specular += textureLoad(mysteryPostSsr, samplePixel, 0).rgb * weight * ratio;
                    specularWeight += weight;
                }
            }
            total += weight;
        }
    }
    // Smooth the short diffuse rays over a small footprint, while keeping
    // the AO sampling footprint and the material-aware SSR edges tighter.
    if (scene.effectOptions.x > 0.5 && scene.options.y > 1.0 && centerDistance < 49.0) {
        let ring = array<vec2i, 8>(
            vec2i(-3, 0), vec2i(3, 0), vec2i(0, -3), vec2i(0, 3),
            vec2i(-2, -2), vec2i(2, -2), vec2i(-2, 2), vec2i(2, 2));
        let center = vec2i(round(half));
        let radiusDepth = 0.32 + centerDistance * 0.029;
        for (var i = 0u; i < 8u; i++) {
            let index = clamp(center + ring[i], vec2i(0), halfSize - 1);
            let depth = postDepth(aoDepthPixel(index, depthSize), depthSize);
            let difference = abs(postViewDistance(depth) - centerDistance);
            let weight = 0.28 * (1.0 - smoothstep(radiusDepth * 0.35, radiusDepth, difference));
            diffuse += textureLoad(mysteryPostSsgi, index, 0).rgb * weight;
            diffuseWeight += weight;
        }
    }
    // At silhouettes all four neighbors can belong to a different object.
    let coverage = smoothstep(0.03, 0.2, total);
    let divisor = 1.0 / max(0.001, total);
    return ScreenLighting(
        select(1.0, mix(1.0, weightedAo * divisor, coverage), scene.renderOptions.x > 0.5),
        diffuse / max(0.001, diffuseWeight) * smoothstep(0.03, 0.2, diffuseWeight),
        specular / max(0.001, specularWeight) * smoothstep(0.032, 0.22, specularWeight),
    );
}

// Narkowicz's CC0 fit to the ACES filmic curve. Apply one exposure and one
// sRGB transfer to the shared linear HDR color from both geometry and sky.
// https://knarkowicz.wordpress.com/2016/01/06/aces-filmic-tone-mapping-curve/
fn mysteryDisplayColor(hdr: vec3f) -> vec4f {
    let exposed = max(vec3f(0), hdr * scene.renderOptions.y);
    var filmic = saturate(exposed / (1.0 + 0.28 * exposed));
    if (scene.renderOptions.w > 0.5) {
        filmic = saturate(exposed * (2.51 * exposed + 0.03) / (exposed * (2.43 * exposed + 0.59) + 0.14));
    }
    let srgb = select(filmic * 12.92, 1.055 * pow(filmic, vec3f(1.0 / 2.4)) - 0.055, filmic > vec3f(0.0031308));
    return vec4f(srgb, 1);
}

@fragment fn presentFS(@builtin(position) fragment: vec4f) -> @location(0) vec4f {
    let pixel = vec2i(fragment.xy);
    let hdr = textureLoad(mysteryPostHdr, pixel, 0);
    let material = screenMaterial(hdr.a);
    let useSSR = scene.effectOptions.y > 0.5 && material.reflectance > 0.0;
    let useAo = scene.renderOptions.x > 0.5 && material.ambient > 0.0;
    if (!useAo && !useSSR && scene.effectOptions.x < 0.5) {
        return mysteryDisplayColor(hdr.rgb);
    }
    let depthSize = vec2i(textureDimensions(mysteryPostDepth));
    let depth = postDepth(pixel, depthSize);
    let distanceToCamera = postViewDistance(depth);
    if (depth >= 1.0 || distanceToCamera >= 69.0) {
        return mysteryDisplayColor(hdr.rgb);
    }
    let effects = upsampleScreenLighting(pixel, distanceToCamera, depthSize, material, useSSR);
    var ambient = effects.ao;
    if (scene.renderOptions.x > 0.5 && scene.options.w > 0.5 && distanceToCamera < 38.0) {
        let point = postWorld(pixel, depth, depthSize);
        let contact = mysteryAmbientOcclusion(point, vec3f(0, 0, 1));
        ambient = min(ambient, mix(contact, 1.0, smoothstep(28.0, 38.0, distanceToCamera)));
    }
    let base = hdr.rgb * mix(1.0, ambient, material.ambient);
    return mysteryDisplayColor(base + effects.diffuse + effects.specular);
}

@fragment fn presentCompactFS(@builtin(position) fragment: vec4f) -> @location(0) vec4f {
    return mysteryDisplayColor(textureLoad(mysteryPostHdr, vec2i(fragment.xy), 0).rgb);
}
