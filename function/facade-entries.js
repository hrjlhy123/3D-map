import {
    GLASS, STONE, METAL, TRIM, BRASS, SHADE, TIMBER, FROSTED, WARM,
} from "./facade-materials.js";

const SIDES = [-1, 1];
const THRESHOLD = .24;

function addDoor(place, span, top, style) {
    const width = span - .24;
    const head = Math.min(top - .15, 2.57);
    const grip = THRESHOLD + .48 * (head - THRESHOLD);

    switch (style) {
        case 0: {
            // Timber leaf with a high glazed panel and full-height sidelights.
            const leaf = width * .59;
            place(0, leaf, THRESHOLD, head, .086, .226, TIMBER);
            place(0, leaf * .71, grip + .16, head - .15, .219, .253, FROSTED);
            place(0, leaf * .69, THRESHOLD + .18, grip - .14, .22, .247, TIMBER, .55);
            place(leaf * .39, .045, grip - .06, grip + .16, .219, .29, BRASS);
            for (const side of SIDES) {
                place(side * width * .407, width * .157, THRESHOLD + .11, head - .07, .083, .153, FROSTED);
                place(side * leaf * .52, .04, THRESHOLD + .013, head - .012, .101, .196, METAL);
            }
            break;
        }
        case 1:
            // Symmetric glass doors with substantial midrails and kick plates.
            for (const side of SIDES) {
                const leafCenter = side * width * .252;
                place(leafCenter, width * .47, THRESHOLD + .065, head, .083, .163, GLASS, .39);
                place(leafCenter, width * .464, THRESHOLD, THRESHOLD + .17, .131, .204, METAL);
                place(leafCenter, width * .46, grip - .047, grip + .037, .153, .203, METAL);
                place(side * width * .094, .044, grip - .16, grip + .27, .157, .252, METAL);
            }
            place(0, .05, THRESHOLD + .012, head - .004, .084, .208, METAL);
            break;
        case 2: {
            // Offset solid door, a tall sidelight, and a divided fanlight above.
            const leaf = width * .63;
            const center = -width * .163;
            const doorHead = head - .26;
            place(center, leaf, THRESHOLD, doorHead, .085, .21, TRIM);
            place(center, leaf * .56, THRESHOLD + .20, grip - .14, .203, .239, SHADE);
            place(center, leaf * .56, grip + .10, doorHead - .11, .202, .241, FROSTED);
            place(center + leaf * .36, .043, grip - .09, grip + .15, .203, .274, BRASS);
            place(width * .34, width * .275, THRESHOLD + .05, doorHead - .018, .083, .179, GLASS, .61);
            place(width * .178, .061, THRESHOLD + .012, doorHead + .015, .09, .218, METAL);
            place(0, width, doorHead + .025, head, .083, .171, FROSTED);
            place(0, width + .045, doorHead - .014, doorHead + .043, .156, .229, METAL);
            place(width * .173, .045, doorHead + .032, head - .012, .157, .213, METAL);
            break;
        }
        default:
            // Tall dual doors with glazed slots in solid panels.
            for (const side of SIDES) {
                const center = side * width * .256;
                const slot = center + side * width * .09;
                place(center, width * .475, THRESHOLD, head, .085, .201, SHADE);
                place(slot, width * .142, THRESHOLD + .32, head - .14, .191, .228, FROSTED);
                place(center - side * width * .114, .046, grip - .23, grip + .21, .193, .27, TRIM);
            }
            place(0, width * .98, head - .012, head + .056, .083, .227, TRIM);
            break;
    }
}

// The part of each landing that reaches the outer columns is at this height.
const LANDINGS = [.242, .135, .112, .119];

function addLanding(place, span, style) {
    const grade = LANDINGS[style];
    switch (style) {
        case 0:
            place(0, span + .31, -.012, grade, .08, 1.075, STONE);
            place(0, span + .34, .199, .245, 1.052, 1.104, TRIM);
            break;
        case 1:
            place(0, span + .34, -.012, grade, .08, 1.104, STONE);
            place(0, span + .13, .119, .244, .077, .677, TRIM);
            break;
        case 2:
            place(0, span + .38, -.012, grade, .08, 1.108, STONE);
            place(0, span + .23, .099, .174, .075, .818, TRIM);
            place(0, span + .08, .16, .241, .07, .542, STONE);
            break;
        default:
            place(0, span + .38, -.012, grade, .08, 1.103, TRIM);
            place(0, span + .22, .105, .24, .076, .716, STONE);
            for (const side of SIDES) {
                const edge = side * (span / 2 + .088);
                place(edge, .158, .098, .315, .451, 1.045, STONE);
                place(edge, .172, .307, .349, .432, 1.059, TRIM);
            }
            break;
    }
    return grade;
}

function addCover(place, span, top, grade, style) {
    const end = span / 2;
    switch (style) {
        case 0:
            // Two crisp courses over the original lintel.
            place(0, span + .25, top + .073, top + .20, -.022, .626, STONE);
            place(0, span + .36, top + .187, top + .261, -.031, .693, TRIM);
            break;
        case 1:
            // Thin blade canopy, carried by steel cheeks.
            place(0, span + .26, top + .116, top + .216, -.027, 1.037, METAL);
            place(0, span + .28, top + .132, top + .192, 1.021, 1.073, TRIM);
            for (const side of SIDES) {
                place(side * (end - .14), .094, top + .005, top + .156, -.014, .926, METAL);
            }
            place(0, .17, top + .077, top + .126, .826, .979, SHADE);
            place(0, .111, top + .066, top + .091, .849, .953, WARM);
            break;
        case 2:
            // Engaged stone pilasters and a broad, shallow frieze.
            place(0, span + .34, top + .055, top + .227, -.018, .497, STONE);
            place(0, span + .37, top + .213, top + .282, -.025, .557, TRIM);
            for (const side of SIDES) {
                const jamb = side * (end - .019);
                place(jamb, .122, .155, top + .079, .132, .286, STONE);
                place(jamb, .173, .117, .222, .108, .327, TRIM);
                place(jamb, .179, top - .075, top + .094, .092, .358, TRIM);
            }
            break;
        default:
            // Freestanding columns carry a deeper stone portico.
            place(0, span + .30, top + .071, top + .211, -.022, 1.153, STONE);
            place(0, span + .37, top + .192, top + .268, -.033, 1.205, TRIM);
            for (const side of SIDES) {
                const column = side * (end - .072);
                place(column, .143, grade + .079, top + .059, .876, 1.017, STONE);
                place(column, .199, grade - .013, grade + .093, .846, 1.048, TRIM);
                place(column, .188, top + .029, top + .101, .854, 1.039, TRIM);
            }
            break;
    }
}

export function addEntry(box, u, top, width, variant) {
    const span = Math.min(2.74, width);
    const place = (offset, length, bottom, head, back, front, material, tone = 0) => {
        box(u + offset, (bottom + head) / 2, length, head - bottom, back, front, material, tone);
    };
    const grade = addLanding(place, span, (variant >> 2) & 3);
    addDoor(place, span, top, variant & 3);
    addCover(place, span, top, grade, (variant >> 4) & 3);
}
