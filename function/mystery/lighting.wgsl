// Mystery has an independent directional light and cloud slab. Neither
// the cloud field nor its movement enters the ground shadow pass.

const mysteryHorizon = vec3f(.40, .55, .73);

// Scene-linear daylight key, warmed to an approximately 4850 K white point.
// The sky probe supplies the indirect exposure in the same radiance units.
fn mysterySunRadiance() -> vec3f {
    return vec3f(6.05, 4.68, 3.58);
}

fn mysterySkyColor(direction: vec3f) -> vec3f {
    let mu = saturate(direction.z);
    let scatterAngle = clamp(dot(direction, scene.sun.xyz), -1., 1.);
    // A finite atmosphere lets the slant column grow at low angles without
    // a singularity at the horizon. Blue scatters faster than red.
    let airMass = inverseSqrt(mu * mu + .035);
    let rayleighPhase = .75 * (1. + scatterAngle * scatterAngle);
    let molecular = (vec3f(1.) - exp(-vec3f(.064, .154, .461) * airMass)) * (.70 * rayleighPhase);
    // Henyey–Greenstein aerosol phase and a narrow, warm solar aureole.
    let mieDenominator = 1.5476 - 1.48 * scatterAngle;
    let mie = .4524 * inverseSqrt(mieDenominator) / mieDenominator;
    let aerosol = vec3f(.028, .020, .013) * mie * (1. - exp(-.37 * airMass));
    let horizonHaze = 1. - smoothstep(.012, .26, mu);
    return mix(molecular + aerosol, mysteryHorizon + aerosol, .76 * horizonHaze * horizonHaze);
}

fn mysteryFresnel(f0: vec3f, cosine: f32) -> vec3f {
    let x = 1. - saturate(cosine);
    let squared = x * x;
    return f0 + (vec3f(1.) - f0) * (squared * squared * x);
}

fn mysteryDirectBRDF(normal: vec3f, view: vec3f, f0: vec3f,
                      diffuse: vec3f, roughness: f32, sunAmount: f32, viewAmount: f32) -> vec3f {
    let halfVector = normalize(view + scene.sun.xyz + vec3f(0., 0., .0001));
    let halfAmount = saturate(dot(normal, halfVector));
    let alpha = roughness * roughness;
    let alphaSq = alpha * alpha;
    let denominator = mix(1., alphaSq, halfAmount * halfAmount);
    let microfacets = alphaSq / max(.000001, 3.14159 * denominator * denominator);
    let visibility = .5 / max(.012,
        sunAmount * sqrt(mix(alphaSq, viewAmount * viewAmount, 1. - alphaSq)) +
        viewAmount * sqrt(mix(alphaSq, sunAmount * sunAmount, 1. - alphaSq)));
    let fresnel = mysteryFresnel(f0, dot(view, halfVector));
    return diffuse * (vec3f(1.) - fresnel) * .31831 + fresnel * microfacets * visibility;
}

fn mysteryIndirectBRDF(roughness: f32, viewAmount: f32) -> vec2f {
    // Epic/Lazarov's analytic fit to the integrated GGX BRDF replaces a LUT.
    let r = roughness * vec4f(-1., -.0275, -.572, .022) + vec4f(1., .0425, 1.04, -.04);
    let a = min(r.x * r.x, exp2(-9.28 * viewAmount)) * r.x + r.y;
    return vec2f(-1.04, 1.04) * a + r.zw;
}

fn mysterySurfaceLighting(world: vec3f, geometricNormal: vec3f, normal: vec3f,
                          base: vec3f, roughness: f32, metallic: f32, occlusion: f32, coat: vec2f,
                          microVisibility: f32) -> vec4f {
    let toEye = scene.eyeTime.xyz - world;
    let eyeDistance = max(.001, length(toEye));
    let viewDirection = toEye / eyeDistance;
    let sunAmount = saturate(dot(normal, scene.sun.xyz));
    let facing = dot(geometricNormal, scene.sun.xyz);
    let surfaceRoughness = clamp(roughness, .16, 1.);
    let viewAmount = max(.001, saturate(dot(normal, viewDirection)));
    let f0 = mix(vec3f(.04), base, metallic);
    let diffuse = base * (1. - metallic);
    var direct = vec3f(0.);
    if (sunAmount > .001 && facing > -.025) {
        let visibility = mysteryShadowVisibility(world, geometricNormal, eyeDistance);
        let sun = mysterySunRadiance() * (sunAmount * visibility * microVisibility * smoothstep(-.025, .075, facing));
        if (scene.effectOptions.w > 0.5) {
            var brdf = mysteryDirectBRDF(normal, viewDirection, f0, diffuse,
                surfaceRoughness, sunAmount, viewAmount);
            if (coat.x > .01) {
                brdf = mysteryClearcoatDirect(brdf, normal, viewDirection, sunAmount, viewAmount, coat.x, coat.y);
            }
            direct = sun * brdf;
        } else {
            direct = sun * base * 0.31831;
        }
    }
    var indirect = base * mix(vec3f(0.21, 0.18, 0.15), vec3f(0.41, 0.51, 0.63), geometricNormal.z * 0.5 + 0.5);
    if (scene.effectOptions.w > 0.5) {
        let envBRDF = mysteryIndirectBRDF(surfaceRoughness, viewAmount);
        let envReflectance = saturate(f0 * envBRDF.x + vec3f(envBRDF.y));
        let irradiance = sampleMysteryIrradiance(world, geometricNormal);
        var reflected = irradiance;
        if ((surfaceRoughness < .72 || metallic > .1) && eyeDistance < 280.) {
            let glossy = reflect(-viewDirection, normal);
            let direction = normalize(mix(glossy, geometricNormal, surfaceRoughness * surfaceRoughness * .47));
            reflected = sampleMysteryIBL(world, direction, surfaceRoughness);
        }
        indirect = irradiance * diffuse * (vec3f(1.) - envReflectance) + reflected * envReflectance;
        if (coat.x > .01) {
            indirect = mysteryClearcoatIndirect(indirect, world, normal, viewDirection, viewAmount, coat.x, coat.y);
        }
    }
    indirect *= saturate(occlusion);
    let airColumn = mix(.78, .26, smoothstep(.35, .93, viewDirection.z));
    let haze = airColumn * (1. - exp(-max(0., eyeDistance - 76.) * .00092));
    let color = mix(indirect + direct, mysteryHorizon, haze);
    let luma = vec3f(.2126, .7152, .0722);
    let indirectFraction = saturate(dot(indirect, luma) * (1. - haze) / max(.001, dot(color, luma)));
    return vec4f(color, indirectFraction);
}

fn mysteryCloudHash(p: vec2f) -> f32 {
    var v = fract(p.xyx * vec3f(.1031, .1030, .0973));
    v += dot(v, v.yzx + 33.33);
    return fract((v.x + v.y) * v.z);
}

fn mysteryCloudNoise(p: vec2f) -> f32 {
    let cell = floor(p);
    let offset = fract(p);
    let blend = offset * offset * (3. - 2. * offset);
    let corners = vec4f(
        mysteryCloudHash(cell),
        mysteryCloudHash(cell + vec2f(1., 0.)),
        mysteryCloudHash(cell + vec2f(0., 1.)),
        mysteryCloudHash(cell + vec2f(1., 1.))
    );
    let rows = mix(corners.xz, corners.yw, blend.x);
    return mix(rows.x, rows.y, blend.y);
}

fn mysteryCloudDensity(p: vec2f, height: f32, detail: bool) -> f32 {
    // Height shifts the horizontal field and erodes both faces of the layer,
    // shaping a genuine density volume while sampling cheap 2D noise.
    let q = p * .0021 + vec2f(9.71, -4.23) + height * vec2f(.47, -.34);
    let broad = mysteryCloudNoise(q);
    let billows = mysteryCloudNoise(q * 2.34 + vec2f(14.3, 5.7));
    var field = broad * .68 + billows * .32;
    if (detail) {
        field += .115 * (mysteryCloudNoise(q * 5.4 - vec2f(9.1, 7.3)) - .5);
    }
    let lower = smoothstep(.0, .33, height);
    let upper = 1. - smoothstep(.51, 1., height);
    return saturate((field - .555) * 5.7 - .91 * (1. - lower * upper));
}

fn mysteryVolumetricSky(direction: vec3f) -> vec3f {
    let skyColor = mysterySkyColor(direction);
    if (direction.z <= .028) { return skyColor; }

    let basic = scene.options.y < .5;
    let detail = scene.options.y > 1.5;
    let eye = scene.eyeTime.xyz;
    let light = scene.sun.xyz;
    let cloudFloor = 450.;
    let cloudCeiling = 755.;
    let lower = max(0., (cloudFloor - eye.z) / direction.z);
    let upper = min((cloudCeiling - eye.z) / direction.z, lower + 2720.);
    if (upper <= lower) { return skyColor; }

    let steps = select(select(4u, 9u, detail), 3u, basic);
    let stepLength = (upper - lower) / f32(steps);
    let wind = vec2f(1.55, -.68) * scene.eyeTime.w * select(1., .48, basic);
    let heightSpan = cloudCeiling - cloudFloor;
    let haze = smoothstep(.028, .19, direction.z);
    let forwardScattering = pow(saturate(dot(direction, light)), 12.);
    var cloudColor = vec3f(0.);
    var transmission = 1.;

    for (var i = 0u; i < steps; i += 1u) {
        let distance = lower + (f32(i) + .5) * stepLength;
        let point = eye + direction * distance;
        let height = saturate((point.z - cloudFloor) / heightSpan);
        let horizontal = point.xy + wind;
        let density = mysteryCloudDensity(horizontal, height, detail);
        if (density < .012) { continue; }

        // Estimate illumination by testing toward the sun. Density at that
        // sample dims the underside and allows sun-facing puffs to stand out.
        var illumination = .43 + height * .4 + density * .12;
        if (!basic) {
            let sunlightDensity = mysteryCloudDensity(horizontal + light.xy * 134.,
                                                   min(1., height + light.z * .372), false);
            illumination = .47 + (density - sunlightDensity) * .83 + height * .32;
        }
        let shade = vec3f(.29, .38, .56);
        let sunlight = vec3f(1.45, 1.36, 1.20);
        let scatter = mix(shade, sunlight, saturate(illumination)) + vec3f(.19, .138, .071) * forwardScattering;
        let opacity = 1. - exp(-density * stepLength * .0096);
        cloudColor += transmission * opacity * scatter;
        transmission *= 1. - opacity;
        if (transmission < .015) { break; }
    }
    // Complete the integration with the underlying sky. At low elevation,
    // the cloud layer gradually gives way to scattering near the horizon.
    return mix(skyColor, cloudColor + transmission * skyColor, haze);
}

struct MysterySkyVertex {
    @builtin(position) clip: vec4f,
    @location(0) ndc: vec2f,
};

@vertex
fn skyVS(@builtin(vertex_index) index: u32) -> MysterySkyVertex {
    let ndc = array<vec2f, 3>(vec2f(-1., -1.), vec2f(3., -1.), vec2f(-1., 3.))[index];
    return MysterySkyVertex(vec4f(ndc, 1., 1.), ndc);
}

@fragment
fn skyFS(input: MysterySkyVertex) -> @location(0) vec4f {
    // Homogeneous subtraction remains well-defined at the far clip plane.
    let far = scene.inverseViewProjection * vec4f(input.ndc, 1., 1.);
    let direction = normalize(far.xyz - scene.eyeTime.xyz * far.w);
    return vec4f(mysteryVisibleSky(direction), 0.);
}
