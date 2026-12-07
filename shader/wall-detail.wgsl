// Generate a seamless, single-channel 4K relief field on the GPU. A 256²
// seed occupies mip 4 temporarily, then the filtered chain overwrites it.
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var linearRepeat: sampler;

struct DetailVertex {
    @builtin(position) position: vec4f,
    @location(0) @interpolate(flat) phase: u32,
};

@vertex
fn detailVertex(@builtin(vertex_index) i: u32, @builtin(instance_index) phase: u32) -> DetailVertex {
    let xy = array<vec2f, 3>(vec2f(-1,-1), vec2f(3,-1), vec2f(-1,3));
    return DetailVertex(vec4f(xy[i], 0, 1), phase);
}

fn pore(p: vec2u) -> f32 {
    var h = (p.x * 0x9e3779b1u) ^ (p.y * 0x85ebca6bu);
    h = (h ^ (h >> 16u)) * 0x7feb352du;
    h = (h ^ (h >> 15u)) * 0x846ca68bu;
    return f32(h >> 8u) / 16777216.;
}

@fragment
fn detailColor(input: DetailVertex) -> @location(0) f32 {
    let xy = input.position.xy;
    if (input.phase == 0u) { return pore(vec2u(xy)); }
    if (input.phase == 1u) {
        let uv = xy / 4096.;
        let sand = textureSampleLevel(source, linearRepeat, uv * 8., 0.).r;
        let grain = textureSampleLevel(source, linearRepeat, uv.yx * 3. + .37, 0.).r;
        let wear = textureSampleLevel(source, linearRepeat, uv, 0.).r;
        return .41 * pore(vec2u(xy)) + .23 * sand + .2 * grain + .16 * wear;
    }
    // One linear tap averages the four parent texels at half resolution.
    return textureSampleLevel(source, linearRepeat, xy * 2. / vec2f(textureDimensions(source)), 0.).r;
}
