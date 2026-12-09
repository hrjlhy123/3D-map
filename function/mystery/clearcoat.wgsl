// Automotive lacquer is a second dielectric lobe over a pigment/metal-flake
// substrate. Light traveling through it loses the reflected portion on
// entry and exit, so the coating does not simply add energy to the base.
fn mysteryVehicleCoat(roughness: f32, style: u32) -> vec2f {
    let finishes = array<vec2f, 8>(
        vec2f(0.95, 0.137), vec2f(0.98, 0.128), vec2f(1.00, 0.117), vec2f(0.96, 0.139),
        vec2f(0.96, 0.132), vec2f(0.93, 0.148), vec2f(0.88, 0.169), vec2f(0.98, 0.124),
    );
    let finish = finishes[style % 8u];
    let wear = smoothstep(0.27, 0.43, roughness);
    return vec2f(finish.x * (1.0 - wear * 0.74), mix(finish.y, 0.31, wear));
}

fn mysteryClearcoatReflectance(viewAmount: f32, coat: f32, roughness: f32) -> f32 {
    let dfg = mysteryIndirectBRDF(roughness, viewAmount);
    return coat * saturate(0.04 * dfg.x + dfg.y);
}

fn mysteryClearcoatDirect(undercoatBrdf: vec3f, normal: vec3f, view: vec3f,
                          sunAmount: f32, viewAmount: f32, coat: f32, roughness: f32) -> vec3f {
    let entering = 1.0 - mysteryFresnel(vec3f(0.04), sunAmount).x;
    let exiting = 1.0 - mysteryFresnel(vec3f(0.04), viewAmount).x;
    let coated = mysteryDirectBRDF(normal, view, vec3f(0.04), vec3f(0), roughness, sunAmount, viewAmount);
    return undercoatBrdf * mix(1.0, entering * exiting, coat) + coated * coat;
}

fn mysteryClearcoatIndirect(undercoat: vec3f, world: vec3f, normal: vec3f, view: vec3f,
                            viewAmount: f32, coat: f32, roughness: f32) -> vec3f {
    let reflected = reflect(-view, normal);
    let environment = sampleMysteryIBL(world, reflected, roughness);
    let reflection = mysteryClearcoatReflectance(viewAmount, coat, roughness);
    // Hemispherical Fresnel for incoming diffuse light, integrated with
    // the cosine-weighted incident distribution (F0 + (1-F0) / 21).
    let averageTransmission = 0.9142857;
    let through = mix(1.0, averageTransmission, coat) * (1.0 - reflection);
    return undercoat * through + environment * reflection;
}
