struct TemporalScene {
    previousViewProjection: mat4x4f,
    inverseViewProjection: mat4x4f,
    options: vec4f,
};

struct TemporalOutput {
    @location(0) display: vec4f,
    @location(1) history: vec4f,
};

@group(0) @binding(0) var<uniform> temporal: TemporalScene;
@group(0) @binding(1) var temporalCurrent: texture_2d<f32>;
@group(0) @binding(2) var temporalHistory: texture_2d<f32>;
@group(0) @binding(3) var temporalDepth: texture_depth_2d;
@group(0) @binding(4) var temporalSampler: sampler;

const temporalNeighbors = array<vec2i, 4>(vec2i(-1, 0), vec2i(1, 0), vec2i(0, -1), vec2i(0, 1));

@vertex fn temporalVS(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    let corners = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
    return vec4f(corners[i], 0, 1);
}

// History alpha is logarithmic view distance, scaled to the first 255
// RGBA8 codes. The last code distinguishes empty sky at any far plane.
fn temporalDepthCode(distance: f32) -> f32 {
    return min(log2(1.0 + 2.0 * distance) / 13.2, 1.0) * (254.0 / 255.0);
}

fn temporalDepthMatch(expected: f32, sampled: f32) -> f32 {
    let skyCode = 254.5 / 255.0;
    if ((expected > skyCode) != (sampled > skyCode)) { return 0.0; }
    return 1.0 - smoothstep(0.9, 2.6, abs(expected - sampled) * 255.0);
}

fn temporalToYCoCg(rgb: vec3f) -> vec3f {
    return vec3f(dot(rgb, vec3f(0.25, 0.5, 0.25)), (rgb.r - rgb.b) * 0.5,
        (rgb.g * 2.0 - rgb.r - rgb.b) * 0.25);
}

fn temporalToRgb(yCoCg: vec3f) -> vec3f {
    let y = yCoCg.x;
    let co = yCoCg.y;
    let cg = yCoCg.z;
    return clamp(vec3f(y + co - cg, y + cg, y - co - cg), vec3f(0), vec3f(1));
}

fn temporalOutput(color: vec3f, code: f32) -> TemporalOutput {
    return TemporalOutput(vec4f(color, 1), vec4f(color, code));
}

@fragment fn temporalFS(@builtin(position) fragment: vec4f) -> TemporalOutput {
    let size = textureDimensions(temporalCurrent);
    let limit = vec2i(size) - 1;
    let pixel = vec2i(fragment.xy);
    let current = textureLoad(temporalCurrent, pixel, 0).rgb;
    let depth = textureLoad(temporalDepth, pixel, 0);
    let pixelUV = fragment.xy / vec2f(size);
    let clipXY = pixelUV * vec2f(2, -2) + vec2f(-1, 1);
    let world = temporal.inverseViewProjection * vec4f(clipXY, depth, 1);
    let sky = depth >= 1.0;
    let currentDistance = 1.0 / max(0.000001, world.w);
    let code = select(temporalDepthCode(currentDistance), 1.0, sky);
    if (temporal.options.x < 0.5 || (sky && temporal.options.y < 0.5)) {
        return temporalOutput(current, code);
    }

    var previous = temporal.previousViewProjection * world;
    var previousDistance = previous.w * currentDistance;
    if (sky) {
        // Subtract the near and far points in homogeneous space so camera
        // translation disappears. Sky pixels carry rotation, never parallax.
        let column = temporal.inverseViewProjection[2];
        let ray = column.xyz * world.w - world.xyz * column.w;
        previous = temporal.previousViewProjection * vec4f(ray, 0);
        previousDistance = currentDistance;
    }
    if (previous.w <= 0.000001) { return temporalOutput(current, code); }

    let historyUV = previous.xy / previous.w * vec2f(0.5, -0.5) + 0.5;
    if (any(historyUV < vec2f(0)) || any(historyUV >= vec2f(1))) {
        return temporalOutput(current, code);
    }
    let historyPixel = vec2i(historyUV * vec2f(size));
    let pastDepth = textureLoad(temporalHistory, historyPixel, 0).a;
    if (pastDepth > 254.5 / 255.0 && temporal.options.y < 0.5) {
        return temporalOutput(current, code);
    }

    let expectedDepth = select(temporalDepthCode(previousDistance), 1.0, sky);
    let motion = length((historyUV - pixelUV) * vec2f(size));
    var confidence = temporalDepthMatch(expectedDepth, pastDepth);
    if (confidence < 0.97 && motion < 0.70) {
        // Raster jitter changes which surface wins a silhouette even at a
        // fixed camera. Require a matching adjacent surface before retaining
        // fractional coverage, and disable this exception during camera motion.
        var edge = 0.0;
        for (var i = 0u; i < 4u; i += 1u) {
            let neighbor = clamp(pixel + temporalNeighbors[i], vec2i(0), limit);
            let neighborDepth = textureLoad(temporalDepth, neighbor, 0);
            let column = temporal.inverseViewProjection[2].w;
            let inverseDistance = world.w + (neighborDepth - depth) * column;
            let distance = (previousDistance / currentDistance) / max(0.000001, inverseDistance);
            let neighborCode = select(temporalDepthCode(distance), 1.0, neighborDepth >= 1.0);
            edge = max(edge, temporalDepthMatch(neighborCode, pastDepth));
        }
        confidence = max(confidence, edge * 0.82 * (1.0 - smoothstep(0.10, 0.70, motion)));
    }
    if (confidence <= 0.01) { return temporalOutput(current, code); }

    // Evaluate the footprint in luma/chroma so bright history fades smoothly
    // at exposure, reflection, and foliage changes without tinting the edge.
    var low = temporalToYCoCg(current);
    var high = low;
    var neighborLuma = 0.0;
    for (var i = 0u; i < 4u; i += 1u) {
        let neighbor = clamp(pixel + temporalNeighbors[i], vec2i(0), limit);
        let color = temporalToYCoCg(textureLoad(temporalCurrent, neighbor, 0).rgb);
        low = min(low, color);
        high = max(high, color);
        neighborLuma += color.x;
    }

    let history = textureSampleLevel(temporalHistory, temporalSampler, historyUV, 0.0).rgb;
    let padding = vec3f(0.006, 0.012, 0.012);
    let clipped = temporalToRgb(clamp(temporalToYCoCg(history), low - padding, high + padding));
    let age = temporal.options.z;
    let historyLimit = select(0.90, age / (age + 1.0), age > 0.5 && age < 8.0);
    let historyWeight = min(historyLimit, mix(0.90, 0.43, smoothstep(0.45, 5.0, motion))) * confidence;
    let blended = sqrt(mix(current * current, clipped * clipped, historyWeight));
    let localRange = high.x - low.x;
    let detail = (temporalToYCoCg(blended).x - 0.25 * neighborLuma) * 0.14;
    let restore = (1.0 - smoothstep(0.12, 0.33, localRange)) * (1.0 - smoothstep(0.8, 3.5, motion));
    // Keep the light presentation sharpening out of the accumulated history.
    let display = clamp(blended + clamp(detail * restore, -0.018, 0.018), vec3f(0), vec3f(1));
    return TemporalOutput(vec4f(display, 1), vec4f(blended, code));
}
