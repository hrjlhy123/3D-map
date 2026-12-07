// Room coordinates have their origin at the bottom left of the front wall.
// All decor is evaluated at ray intersections. No room meshes or textures.
fn roomRect(p: vec2f, center: vec2f, radius: vec2f, aa: f32) -> f32 {
    let d = abs(p - center);
    let mask = smoothstep(vec2f(-aa),vec2f(aa),radius - d)
             - smoothstep(vec2f(-aa),vec2f(aa),-radius - d);
    return mask.x * mask.y;
}

// The cone scattered by the pane widens behind it. Filter the signed-distance
// masks at each layer's depth, retaining the pixel footprint on small windows.
fn glassSpread(z: f32, pixelWidth: f32, roughness: f32) -> f32 {
    let scatter = (.0025 + .009 * z) * roughness;
    return sqrt(scatter * scatter + pixelWidth * pixelWidth);
}

// Eight fitted back walls combine with eight independent furniture groups.
fn fittedWall(p: vec2f, design: u32, wall: vec3f, wood: vec3f, aa: f32) -> vec3f {
    let dark = vec3f(.10,.14,.19);
    let linen = vec3f(.78,.74,.64);
    var c = wall;
    switch design {
        case 0u: { // Gallery wall and floating ledge
            let x = abs(p.x - .5);
            let panel = vec2f(abs(x - .21 * step(.105, x)), p.y);
            c = mix(c, dark, roomRect(panel, vec2f(0,.59), vec2f(.091,.154), aa));
            let art = mix(wood, linen, smoothstep(.51,.62,p.y + panel.x));
            c = mix(c, art, roomRect(panel, vec2f(0,.59), vec2f(.078,.136), aa));
            c = mix(c, wood, roomRect(p, vec2f(.5,.37), vec2f(.36,.022), aa));
        }
        case 1u: { // Tall bookcase and a narrow side door
            let shelf = roomRect(p, vec2f(.33,.423), vec2f(.246,.423), aa);
            let grid = cos(p * vec2f(37.7,43.98));
            let books = mix(dark, wood, .46 + .15 * grid.y + .06 * grid.x);
            c = mix(c, books, shelf);
            c = mix(c, wood, roomRect(p, vec2f(.79,.36), vec2f(.113,.36), aa));
            c = mix(c, linen, roomRect(p, vec2f(.86,.32), vec2f(.016,.009), aa));
        }
        case 2u: { // Paired sliding panels with long brass handles
            let x = abs(p.x - .5);
            let inlay = vec2f(abs(x - .175), p.y);
            c = mix(c, dark, roomRect(p, vec2f(.5,.413), vec2f(.364,.413), aa));
            c = mix(c, wood, roomRect(inlay, vec2f(0,.411), vec2f(.169,.405), aa));
            c = mix(c, wall, roomRect(inlay, vec2f(0,.56), vec2f(.138,.201), aa));
            c = mix(c, linen, roomRect(vec2f(x,p.y), vec2f(.043,.345), vec2f(.007,.094), aa));
        }
        case 3u: { // Slatted media wall and low cabinet
            c *= .95 + .018 * cos(p.x * 62.83);
            c = mix(c, dark, roomRect(p, vec2f(.48,.523), vec2f(.263,.163), aa));
            c = mix(c, dark * 1.6, roomRect(p, vec2f(.48,.523), vec2f(.248,.147), aa));
            c = mix(c, wood, roomRect(p, vec2f(.48,.165), vec2f(.349,.112), aa));
            c = mix(c, dark, roomRect(p, vec2f(.48,.286), vec2f(.359,.014), aa));
        }
        case 4u: { // Interior transom over fluted wainscoting
            let uprights = .86 - .12 * cos(p.x * 31.42);
            c = mix(c, wood, 1. - smoothstep(.36-aa,.36+aa,p.y));
            c = mix(c, dark, roomRect(p, vec2f(.5,.686), vec2f(.417,.145), aa));
            c = mix(c, mix(wall, linen, .57), roomRect(p, vec2f(.5,.687), vec2f(.399,.121), aa)
                    * uprights);
        }
        case 5u: { // Staggered shelves with ceramics and storage boxes
            for (var row = 1.; row <= 3.; row += 1.) {
                let local = p - vec2f(.14 * (row - 2.), row * .2);
                let shelf = roomRect(local, vec2f(.43,.026), vec2f(.248,.013), aa);
                let vase = roomRect(local, vec2f(.57,.089), vec2f(.036,.052), aa);
                let bin = roomRect(local, vec2f(.323,.073), vec2f(.081,.036), aa);
                c = mix(c, wood, shelf);
                c = mix(c, dark, bin);
                c = mix(c, linen, vase);
            }
        }
        case 6u: { // Pinboard with prints, side storage
            c = mix(c, wood, roomRect(p, vec2f(.362,.593), vec2f(.28,.193), aa));
            c = mix(c, linen, roomRect(p, vec2f(.26,.622), vec2f(.107,.11), aa));
            c = mix(c, dark, roomRect(p, vec2f(.481,.561), vec2f(.07,.085), aa));
            c = mix(c, dark, roomRect(p, vec2f(.824,.396), vec2f(.112,.396), aa));
            c = mix(c, wood, roomRect(p, vec2f(.824,.38), vec2f(.096,.364), aa)
                    * (.83 - .12 * cos(p.y * 31.42)));
        }
        default: { // Arched alcove with an inset bench
            let arch = length(vec2f(p.x - .5, max(0.,p.y - .515) * .87));
            c = mix(c, wood, 1. - smoothstep(.289-aa,.289+aa,arch));
            c = mix(c, wall * .67, 1. - smoothstep(.258-aa,.258+aa,arch));
            c = mix(c, linen, roomRect(p, vec2f(.5,.213), vec2f(.274,.042), aa));
        }
    }
    return c;
}

fn silhouetteRect(p: vec2f, center: vec2f, radius: vec2f, width: f32) -> f32 {
    let d = abs(p - center) - radius;
    return 1. - smoothstep(-width, width, max(d.x, d.y));
}

fn roomBlend(glass: vec3f, room: vec3f, facing: f32, fade: f32, lit: f32, finish: u32) -> vec3f {
    let grazing = 1. - facing;
    var reflection = mix(glass,vec3f(.42,.59,.77),lit * (.10 + .35 * grazing));
    var transmission = (.65 + .13 * lit) * (.67 + .33 * facing);
    var c = room;
    if (finish == 0u) {
        let fresnel = grazing * grazing * grazing;
        reflection = mix(glass, vec3f(.55,.71,.87), fresnel);
        transmission = (.87 + .06 * lit) * (1. - .84 * fresnel);
    } else if (finish == 2u) {
        reflection = mix(glass, vec3f(.30,.47,.65), .08 + .68 * grazing);
        transmission = (.47 + .12 * lit) * (.46 + .54 * facing);
        c *= mix(vec3f(.72,.84,.92), vec3f(.85,.90,.94), lit);
    }
    return mix(glass, mix(reflection,c,transmission), fade);
}

fn roomGlass(glass: vec3f, uv: vec2f, ray: vec3f, size: vec2f, pixel: vec2f,
             bits: u32, lamp: vec4f, scale: f32, finish: u32) -> vec3f {
    let range = length(ray);
    let facing = clamp(ray.z / max(range,.001), 0., 1.);
    let footprint = max(pixel.x, pixel.y);
    if (facing <= .01) { return glass; }
    // Retain the room as it gets smaller, fading contrast near one pixel
    // and where reflections dominate at grazing angles.
    let fade = smoothstep(.01,.39,facing) * (1. - .72 * smoothstep(.11,.48,footprint));

    let kind = (bits >> 3u) & 7u;
    let design = (bits >> 6u) & 7u;
    let sill = f32((bits >> 9u) & 127u) * .01;
    let palette = (bits >> 16u) & 3u;
    let depth = 3.1 + .55 * f32((bits >> 18u) & 3u);
    let mirror = (bits & (1u << 20u)) != 0u;
    let drape = (bits >> 21u) & 3u;
    let lit = step(.01, lamp.a);
    let room = vec2f(max(3.25, size.x + .84), size.y + sill + .38);
    let origin = vec2f((uv.x - .5) * size.x + room.x * .5, uv.y * size.y + sill);
    let slope = ray.xy / max(.0001,ray.z);
    let cloth = array<vec3f,4>(vec3f(.27,.41,.48),vec3f(.46,.34,.29),vec3f(.28,.32,.46),vec3f(.28,.43,.40))[palette];
    let wood = mix(vec3f(.46,.356,.272), cloth, .38);
    let wall = mix(vec3f(.66,.69,.70),cloth,.24);
    let light = mix(vec3f(.76,.87,1.), lamp.rgb * (1.02 + .43 * lamp.a), lit);
    let propZ = depth * (.34 + .071 * f32(design & 3u));
    let roughness = select(select(1., .36, finish == 2u), .09, finish == 0u);
    let detail = select(0., (1. - smoothstep(32. * scale,74. * scale,range))
        * (1. - smoothstep(.024,.078,footprint)), scale > .5);
    let detailedBlend = smoothstep(.0,.45,detail);
    var simplified = vec3f(0.);
    if (detailedBlend < 1.) {
        // Wall and furniture use separate parallax planes. This path skips
        // reveal intersections, fitted furniture, plants and drapes.
        let inside = origin / room;
        let direction = slope / room;
        let farPoint = inside + clamp(direction * depth, vec2f(-.39,-.45), vec2f(.39,.40));
        let nearPoint = inside + clamp(direction * propZ, vec2f(-.24,-.29), vec2f(.24,.26));
        let back = vec2f(select(farPoint.x,1.-farPoint.x,mirror), farPoint.y);
        let prop = vec2f(select(nearPoint.x,1.-nearPoint.x,mirror)
            + select(-.064,.064,design >= 4u), nearPoint.y);
        let blur = clamp(.007 + .028 * roughness + .44 * footprint, .008, .22);
        let panel = silhouetteRect(back, vec2f(.34 + .10 * f32(design & 3u),.56), vec2f(.22,.16), blur);
        let floor = 1. - smoothstep(.14 - blur, .20 + blur, back.y);
        let shell = mix(mix(wall, wood, floor * .65), mix(wood, cloth, .37), panel * .55);
        let top = .30 + .045 * f32(kind & 3u);
        let width = .31 - .09 * f32(kind >> 2u);
        let body = silhouetteRect(prop, vec2f(.5,top * .5), vec2f(width,top * .5), blur);
        let backrest = silhouetteRect(prop, vec2f(.44,top), vec2f(width * .7,.086), blur);
        simplified = mix(shell + vec3f(lamp.a * .15), cloth * .85, .93 * max(body, backrest)) * light;
        if (detailedBlend <= .001) { return roomBlend(glass,simplified,facing,fade,lit,finish); }
    }

    // Nearest positive intersection with the four reveals or the back wall.
    let edge = select(origin, room - origin, slope > vec2f(0.));
    let travel = edge / max(abs(slope), vec2f(.00001));
    let t = min(depth, min(travel.x,travel.y));
    let hit = clamp((origin + slope * t) / room, vec2f(0.), vec2f(1.));
    let p = vec2f(select(hit.x, 1. - hit.x, mirror), hit.y);
    let pixelWidth = clamp(.54 * footprint * (1. + t / max(range,.01)), .001, .11);
    let aa = glassSpread(t, pixelWidth, roughness);
    var c = wall;
    if (t == depth) {
        // Keep a broad panel or cabinet visible when individual fittings
        // would be too small. It still follows the back wall in parallax.
        if (detail < .999) {
            let panelX = .34 + .10 * f32(design & 3u);
            let panel = roomRect(p, vec2f(panelX,.56), vec2f(.22,.16), aa);
            c = mix(wall, mix(wood, cloth, .37), .52 * panel * (1. - detail));
        }
        if (detail > .001) { c = mix(c, fittedWall(p,design,wall,wood,aa),detail); }
        c *= .76 + .24 * smoothstep(0.,.16,min(p.x,1.-p.x));
    } else if (travel.x < travel.y) {
        let side = vec2f(t / depth, p.y);
        c *= select(.71, .91, slope.x > 0.);
        let frame = roomRect(side, vec2f(.55,.57), vec2f(.18,.17), aa);
        let art = roomRect(side, vec2f(.55,.57), vec2f(.162,.149), aa);
        c = mix(c, mix(wood * .6,cloth,art),frame * detail);
        c *= .76 + .24 * smoothstep(.0,.2,1.-side.x);
    } else if (slope.y < 0.) {
        let floorUV = vec2f(p.x, t / depth);
        c = wood * (.81 - .025 * cos(p.x * 62.83));
        c = mix(c, cloth * .8, roomRect(floorUV, vec2f(.5,.52), vec2f(.36,.29), aa));
        let shadow = vec2f((p.x - .5) * 2.35, (t - propZ) * 1.8);
        c *= 1. - .34 * detail * (1. - smoothstep(.14,1.,dot(shadow,shadow)));
    } else {
        let spot = vec2f(abs(p.x - .5) - .226, t / depth - .52);
        let bulb = 1. - smoothstep(.032-aa,.032+aa,length(spot));
        c = mix(wall * .88, vec3f(.41 + .37 * lamp.a), bulb);
    }
    // Contact shadows at the skirting, cornice and front reveal.
    if (travel.y > t) {
        c *= .69 + .31 * smoothstep(.0,.15,min(p.y,1.-p.y));
        c = mix(c, wood * .63, 1.-smoothstep(.028,.028+aa,p.y));
    }
    c *= (.74 + .26 * smoothstep(0.,.83,t)) * (.86 + .14 * p.y);
    let litArea = max(0.,1.-length((p - vec2f(.51,.7)) * vec2f(1.8,2.)));
    c += vec3f(.31 * lamp.a * litArea);
    c = mix(c, wall * .85, .20 * roughness * smoothstep(.25,4.5,t)) * light;

    // A separate depth plane keeps silhouettes anchored as the camera moves.
    if (propZ < t) {
        let prop = (origin + slope * propZ) / room;
        let shift = select(-.064,.064,design >= 4u);
        let coord = vec2f(select(prop.x,1.-prop.x,mirror) + shift, prop.y);
        let propAA = glassSpread(propZ, pixelWidth, roughness);
        let roomColor = c;
        if (detail < .999) {
            let top = .30 + .045 * f32(kind & 3u);
            let width = .31 - .09 * f32(kind >> 2u);
            let body = roomRect(coord, vec2f(.5,top * .5), vec2f(width,top * .5), propAA);
            let back = roomRect(coord, vec2f(.44,top), vec2f(width * .7,.086), propAA);
            c = mix(roomColor, mix(cloth, wood * .63, .52) * light, .85 * max(body, back));
        }
        if (detail > .001) {
            let obj = furniture(coord,kind,propAA,cloth,lamp);
            c = mix(c, mix(roomColor, obj.rgb, obj.a), detail);
        }
    }
    // A potted plant just behind the glass moves past the furniture and
    // partially hides it. Limit it to larger panes with a clear side.
    if (detail > .001 && size.x > 1.5 && (design & 1u) == 0u && t > .45) {
        let nearUV = (origin + slope * .45) / room;
        let plant = vec2f((select(nearUV.x,1.-nearUV.x,mirror) - .226) * 1.18,
            nearUV.y * (1.02 + .062 * f32(palette)));
        let nearAA = glassSpread(.45,pixelWidth,roughness);
        let pot = roomRect(plant,vec2f(0,.123),vec2f(.047 + plant.y * .08,.123),nearAA);
        let lip = roomRect(plant,vec2f(0,.238),vec2f(.072,.014),nearAA);
        let stem = roomRect(plant,vec2f(0,.337),vec2f(.004,.10),nearAA);
        let leaf = vec2f(abs(plant.x),plant.y + plant.x * .19);
        let top = length(vec2f((plant.x - (plant.y-.42)*.15) * 43.,(plant.y - .493) * 9.));
        let bough = leaf - vec2f(.054,.424);
        let upper = length(vec2f((bough.x + bough.y) * 7.,(bough.y - bough.x * 1.44) * 31.));
        let sprig = leaf - vec2f(.061,.335);
        let lower = length(vec2f(sprig.x * 14.,(sprig.y - sprig.x * .43) * 43.));
        let foliage = min(top,min(upper,lower));
        let green = 1. - smoothstep(1.-nearAA*24.,1.+nearAA*24.,foliage);
        let mask = max(max(pot,lip),max(stem,green));
        let planter = mix(wood * (.65 + plant.x * 2.7),wall * .84,lip);
        let leaves = vec3f(.14,.31,.255) * (.37 + plant.y + .27 * foliage);
        c = mix(c, mix(planter, leaves,max(stem,green)) * light, detail * mask);
    }
    if (drape != 0u) {
        let x = uv.x + slope.x * .09 / size.x;
        let edgeX = select(min(x,1.-x),select(x,1.-x,mirror),drape == 1u);
        let hem = .053 * f32(drape) + .023 * cos(uv.y * 6.);
        let folds = .69 + .10 * cos(x * 97.) * detail;
        let hemAA = glassSpread(.09,pixelWidth,roughness);
        c = mix(c, wall * light * folds, .91 * (1. - smoothstep(hem-hemAA,hem+hemAA,edgeX)));
    }
    return roomBlend(glass,mix(simplified,c,detailedBlend),facing,fade,lit,finish);
}
