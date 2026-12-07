// A single projected plane per room. Fold symmetric parts around their
// centreline, union each material's silhouettes, then antialias once per layer.
fn furnRect(p: vec2f, x: f32, y: f32, halfW: f32, halfH: f32) -> f32 {
    let d = abs(p - vec2f(x, y)) - vec2f(halfW, halfH);
    return max(d.x, d.y);
}

fn furnPad(p: vec2f, x: f32, y: f32, halfW: f32, halfH: f32) -> f32 {
    let d = abs(p - vec2f(x, y)) - vec2f(halfW, halfH);
    return max(max(d.x, d.y), (d.x + d.y + min(.023, halfH * .55)) * .7071);
}

fn furniture(p: vec2f, kind: u32, aa: f32, tint: vec3f, lamp: vec4f) -> vec4f {
    let pair = vec2f(abs(p.x - .5), p.y);
    var legs = 1.;
    var body = 1.;
    var trim = 1.;
    var accent = 1.;
    var glow = 1.;
    var sheen = 0.;
    let lit = step(.01, lamp.a);
    var lightColor = mix(vec3f(.34,.32,.27), lamp.rgb * (.64 + .36 * lamp.a), lit);
    switch kind {
        case 0u: { // Two upholstered cushions and a low table on tapered feet.
            legs = min(furnRect(pair, .256, .06, .014, .06),
                       furnRect(p, .811, .121, .035, .121));
            body = min(furnPad(pair, .127, .232, .125, .106),
                       furnPad(pair, .266, .172, .042, .094));
            trim = furnPad(p, .5, .145, .226, .049);
            accent = min(furnRect(p, .49, .115, .169, .015),
                         furnRect(vec2f(abs(p.x - .49) - p.y * .12, p.y), .119, .052, .008, .052));
            // A tall vase with a spray of leaves near one arm.
            body = min(body, furnPad(p, .811, .32, .043, .084));
            let leaf = vec2f(abs(p.x - .811) - (p.y - .39) * .31, p.y);
            accent = min(accent, furnPad(leaf, .011, .465, .019, .084));
        }
        case 1u: { // Wingback reading chair and a standing lamp with a linen shade.
            let chair = vec2f(abs(p.x - .407), p.y);
            legs = min(furnRect(chair, .117, .067, .013, .067),
                       furnRect(p, .692, .276, .006, .276));
            body = furnPad(p, .407, .273, .137, .162);
            trim = min(furnPad(chair, .136, .205, .036, .094),
                       furnPad(p, .407, .179, .113, .045));
            accent = min(furnRect(p, .692, .012, .071, .012),
                         furnPad(p, .388, .274, .069, .051));
            glow = furnRect(p, .692, .564, .091 - .29 * (p.y - .564), .063);
        }
        case 2u: { // Bed with inset headboard, two pillows and bedside lamps.
            legs = min(furnRect(p, .5, .115, .246, .095),
                       furnRect(pair, .315, .088, .056, .088));
            body = min(furnPad(p, .5, .278, .248, .137),
                       furnRect(pair, .315, .245, .006, .071));
            trim = min(furnPad(pair, .104, .239, .1, .051),
                       furnRect(pair, .315, .175, .063, .013));
            accent = furnPad(p, .5, .147, .26, .067);
            glow = furnPad(pair, .315, .349, .056, .048);
        }
        case 3u: { // Dining chairs, oak table, ceramic vase and a hanging dome.
            legs = min(furnRect(pair, .247, .16, .012, .16),
                       furnRect(p, .49, .868, .004, .132));
            body = min(furnPad(pair, .237, .29, .05, .081),
                       furnRect(pair, .141, .119, .013, .119));
            trim = min(furnRect(p, .5, .248, .208, .018),
                       furnRect(pair, .245, .15, .074, .013));
            accent = furnPad(p, .536, .316, .03, .055);
            glow = furnPad(p, .49, .702, .105 - (p.y - .702) * .71, .048);
        }
        case 4u: { // Workstation, wide monitor, laptop and a desk pedestal.
            legs = min(furnRect(pair, .264, .125, .01, .125),
                       furnRect(p, .468, .31, .012, .067));
            body = min(furnRect(p, .666, .125, .079, .125),
                       furnPad(p, .468, .429, .133, .101));
            trim = min(furnRect(p, .5, .254, .306, .015),
                       furnRect(p, .468, .277, .059, .009));
            accent = furnPad(p, .683, .333, .074, .065);
            glow = furnRect(p, .468, .435, .12, .082);
            lightColor = vec3f(.47,.74,.86) * (.52 + .48 * lit);
        }
        case 5u: { // Meeting table, four high-back chairs and linear pendant.
            let seat = vec2f(abs(pair.x - .163), p.y);
            legs = min(furnRect(seat, .076, .086, .009, .086),
                       furnRect(pair, .185, .847, .003, .155));
            body = min(furnPad(seat, .076, .302, .065, .133),
                       furnRect(pair, .195, .121, .022, .121));
            trim = furnRect(p, .5, .252, .34, .02);
            accent = furnRect(pair, .205, .318, .061, .047);
            glow = furnRect(p, .5, .7, .237, .013);
        }
        case 6u: { // Bistro booth, pedestal table, two cone pendants.
            legs = min(furnRect(p, .5, .128, .015, .128),
                       furnRect(pair, .183, .86, .004, .14));
            body = min(furnPad(pair, .318, .203, .05, .203),
                       furnRect(pair, .245, .082, .078, .082));
            trim = min(furnPad(pair, .244, .16, .097, .027),
                       furnRect(p, .5, .259, .193, .018));
            accent = min(furnRect(p, .5, .013, .08, .013),
                         furnPad(p, .444, .307, .026, .031));
            glow = furnRect(pair, .183, .676, .059 - (p.y - .676) * .65, .058);
        }
        default: { // Store counter with an illuminated two-tier display case.
            legs = min(furnRect(p, .5, .146, .344, .146),
                       furnRect(p, .415, .419, .218, .135));
            body = min(furnRect(p, .5, .156, .329, .116),
                       furnRect(p, .415, .418, .204, .12));
            trim = min(furnRect(p, .5, .297, .362, .017),
                       furnRect(p, .415, .423, .212, .009));
            let shelf = vec2f(abs(fract((p.x - .219) / .098) - .5) * .098, abs(p.y - .416));
            let h = .027 + .006 * cos((p.x - .268) * 32.);
            let goods = furnPad(shelf, 0., .069, .029, h);
            let till = furnPad(vec2f(p.x + .17 * (p.y - .375),p.y), .74, .357, .059, .05);
            accent = min(till, max(goods, abs(p.x - .415) - .196));
            glow = min(furnRect(p, .415, .532, .202, .009),
                       furnRect(p, .74, .374, .045, .018));
            // Blur the fine slats into the timber and feather the display glass.
            let pane = furnRect(p,.415,.421,.20,.107);
            sheen = (.1 + .13 * (1. - smoothstep(.0,.08,abs(p.x - .38 - (p.y - .4) * .46))))
                    * (1. - smoothstep(-aa,aa,pane));
        }
    }
    let feather = max(aa, .0005);
    let widths = vec4f(legs, body, trim, accent);
    let coverage = vec4f(1.) - smoothstep(vec4f(-feather), vec4f(feather), widths);
    let lightMask = 1. - smoothstep(-feather, feather, glow);
    let ink = vec3f(.074,.112,.164);
    let wood = mix(vec3f(.48,.36,.271), vec3f(.67,.46,.275), lit);
    var rgb = mix(ink, tint * (.62 + .38 * p.y), coverage.y);
    rgb = mix(rgb, wood, coverage.z);
    rgb = mix(rgb, mix(ink, tint, .36), coverage.w);
    rgb = mix(rgb, vec3f(.69,.84,.93), sheen);
    rgb *= mix(vec3f(.86,.95,1.), vec3f(.37) + lamp.rgb * (.52 + .28 * lamp.a), lit);
    let opacity = max(max(coverage.x, coverage.y), max(coverage.z, coverage.w));
    return vec4f(mix(rgb, lightColor, lightMask), max(opacity, lightMask));
}
