import { METAL, STONE, TRIM, BRASS, TIMBER, WARM, LOUVER, MULLION, MOULDING, SPANDREL } from './facade-materials.js';

// The geometry is defined in a local elevation. Every sloping member is an
// actual rotated prism, including the short segments of the arched heads.
function beam(box, x0, z0, x1, z1, thickness, front, material = MULLION) {
    const length = Math.hypot(x1 - x0, z1 - z0);
    // The shader uses the positive cosine. Reverse right-to-left segments
    // so both sides of a fanlight meet the apex with the correct slope.
    const sine = (x1 < x0 ? z0 - z1 : z1 - z0) / length;
    box((x0 + x1) / 2, (z0 + z1) / 2, length + .012, thickness,
        .092, front, material, sine);
}

// Eight sash layouts and eight heads. The opening, base jambs and pane are
// shared with the simplified street model so the silhouettes stay aligned.
export function addWindow(box, u, bottom, top, width, variant) {
    const sash = variant & 7, head = variant >> 3;
    const h = top - bottom;
    const left = u - width / 2, right = u + width / 2;
    const bar = Math.min(.064, width * .041, h * .045);
    const rise = h * [.0, .22, .29, .26, .2, .31, .15, .24][head];
    const spring = top - rise;
    const height = spring - bottom;
    const upright = (fraction, depth = .162) =>
        box(left + width * fraction, bottom + height / 2, bar, height, .085, depth, METAL);
    const crossbar = (fraction, depth = .17) =>
        box(u, bottom + height * fraction, width, bar, .085, depth, METAL);

    switch (sash) {
        case 0: // Double-hung, with an overlapping meeting rail.
            crossbar(.48, .18);
            box(u, bottom + height * .48 - bar, width, bar * .6, .09, .13, TRIM);
            break;
        case 1: upright(.5); break;
        case 2: upright(.24); upright(.76); break;
        case 3: upright(.5); crossbar(.47); break;
        case 4: upright(1 / 3); upright(2 / 3); crossbar(.68); break;
        case 5: // Asymmetric vent to the side of a large picture window.
            upright(.72, .198);
            for (const t of [.32, .66]) box(u + .36 * width, bottom + height * t,
                width * .28, bar, .09, .152, METAL);
            break;
        case 6: // Industrial glazing.
            for (const t of [.25, .5, .75]) upright(t);
            crossbar(.33); crossbar(.67);
            break;
        case 7: // Diamond leadwork.
            for (const side of [left, right]) {
                beam(box, side, bottom + height / 2, u, bottom, bar * .72, .157);
                beam(box, side, bottom + height / 2, u, spring, bar * .72, .157);
            }
            break;
    }

    if (head === 0) return;
    box(u, spring, width, bar * 1.28, .085, .19, TRIM);
    switch (head) {
        case 1: // Paired upper lights.
            box(u, spring + rise / 2, bar, rise, .085, .17, METAL);
            break;
        case 2: // Segmental arch with a radial fanlight and masonry spandrels.
            box(u, spring + rise / 2, width, rise, .094, .18, SPANDREL);
            for (let i = 0; i < 8; i++) {
                const a = Math.PI * i / 8, b = Math.PI * (i + 1) / 8;
                const x = u + width * .5 * Math.cos(a), z = spring + rise * Math.sin(a);
                beam(box, x, z, u + width * .5 * Math.cos(b), spring + rise * Math.sin(b), bar * 1.3, .23, MOULDING);
                if (i === 2 || i === 4 || i === 6) beam(box, u, spring, x, z, bar * .65, .168);
            }
            break;
        case 3: // Peaked gable.
            beam(box, left, spring, u, top, bar * 1.35, .216, MOULDING);
            beam(box, u, top, right, spring, bar * 1.35, .216, MOULDING);
            break;
        case 4: // Narrow continuous clerestory with a projecting drip cap.
            box(u, top - .025, width + .09, .07, .12, .36, METAL);
            break;
        case 5: // Five-light transom.
            for (let i = 1; i < 5; i++) box(left + width * i / 5, spring + rise / 2,
                bar * .75, rise, .085, .16, METAL);
            break;
        case 6: // Recessed brass grille.
            box(u, spring + rise * .52, width, bar * .56, .091, .153, BRASS);
            for (const side of [-1, 1]) box(u + side * .33 * width, spring + rise / 2,
                bar, rise, .087, .17, TRIM);
            break;
        case 7: // Vented hopper with inclined blades.
            for (let i = 0; i < 3; i++) box(u, spring + rise * (i + .5) / 3,
                width, .038, .113, .265, LOUVER, .38);
            break;
    }
}

// Independent 4 × 4 × 4 combinations. Sills stay clear of balcony doors,
// and side shutters are fitted only in the space left between adjacent bays.
export function addWindowTrim(box, u, bottom, top, width, step, trim, balcony, lamp) {
    const sill = trim & 3, hood = (trim >> 2) & 3, shutter = trim >> 4;
    const h = top - bottom, z = (top + bottom) / 2;
    const span = Math.min(width + .29, step - .06);
    if (!balcony) {
        switch (sill) {
            case 0: box(u, bottom - .07, span, .10, .02, .41, STONE); break;
            case 1:
                box(u, bottom - .105, width, .12, 0, .24, TRIM);
                box(u, bottom - .02, span, .065, .24, .38, METAL);
                break;
            case 2:
                for (const side of [-1, 1]) box(u + side * width * .36, bottom - .16,
                    .16, .24, 0, .29, STONE);
                break;
            case 3:
                box(u, bottom, span, .10, .12, .43, METAL);
                box(u, bottom + .065, span, .09, .38, .43, BRASS);
                break;
        }
    }
    if (hood === 1) {
        box(u, top + .06, span, .09, .01, .54, LOUVER, .23);
    } else if (hood === 2) {
        box(u, top + .09, span, .105, 0, .34, STONE);
        box(u, top + .17, width * .61, .09, 0, .24, TRIM);
    } else if (hood === 3) {
        for (const side of [-1, 1]) box(u + side * width * .418, top + .075, .12, .18, 0, .46, METAL);
        box(u, top + .155, span, .055, 0, .49, TRIM);
    }

    const available = (step - width) / 2 - .145;
    if (shutter && available >= .13 && !balcony) {
        const w = Math.min(available, width * .18, .38);
        for (const side of [-1, 1]) {
            const x = u + side * (width / 2 + .08 + w / 2);
            if (shutter === 1) {
                box(x, z, w, h, 0, .126, TIMBER);
                for (const t of [.18, .82]) box(x, bottom + t * h, w, .067, .12, .16, METAL);
            } else if (shutter === 2) {
                box(x, z, w, h, 0, .105, METAL);
                for (let i = 0; i < 6; i++) box(x, bottom + h * (i + .5) / 6, w, .055, .10, .235, LOUVER, .43);
            } else {
                for (const t of [-.28, .28]) box(x + t * w, z, w * .35, h, 0, .255, TRIM);
            }
        }
    }
    if (lamp) {
        box(u, top - .045, width * .68, .055, .175, .24, WARM, .8);
    }
}
