import { STONE, METAL, TRIM, BRASS, TIMBER, FROSTED } from './facade-materials.js';

const frames = [
    { post: .076, postDepth: .107, cap: .084, capHeight: .062, height: 1.04, material: METAL },
    { post: .111, postDepth: .119, cap: .158, capHeight: .088, height: 1.09, material: TIMBER },
    { post: .184, postDepth: .163, cap: .180, capHeight: .106, height: 1.11, material: STONE },
    { post: .128, postDepth: .143, cap: .115, capHeight: .078, height: 1.07, material: METAL }
];

function addDeck(box, u, top, span, depth, deep) {
    const thickness = deep ? .235 : .169;
    box(u, top - thickness / 2, span, thickness, -.031, depth, STONE);
    if (deep) {
        // Two supports run under the slab and intersect the wall.
        for (const side of [-1, 1]) {
            box(u + side * span * .32, top - .30, .21, .17, -.024, depth * .66, TRIM);
        }
    }
}

function addFrontInfill(front, kind, u, width, lower, upper) {
    const center = (lower + upper) / 2;
    const height = upper - lower;

    switch (kind) {
        case 0: { // Narrow, upright iron balusters.
            const count = Math.max(4, Math.min(15, Math.ceil(width / .28)));
            for (let i = 0; i < count; i++) {
                front(u + ((i + .5) / count - .5) * width, center, .034, height, .041, METAL);
            }
            break;
        }
        case 1: { // Horizontal steel channels with structural mullions.
            for (let i = 1; i <= 4; i++) {
                front(u, lower + height * i / 5, width, i === 2 ? .061 : .038, .047, METAL);
            }
            break;
        }
        case 2: { // Glazed panels in a narrow frame.
            const panes = Math.ceil(width / 1.28);
            const paneWidth = width / panes;
            for (let i = 0; i < panes; i++) {
                front(u + ((i + .5) / panes - .5) * width, center, paneWidth - .029, height, .034, FROSTED);
            }
            break;
        }
        case 3: { // Solid parapet with a raised moulded band.
            front(u, center, width, height, .093, STONE);
            front(u, lower + height * .73, width - .018, .088, .027, TRIM, .052);
            break;
        }
        case 4: { // Alternating timber slats on a metal strap.
            const count = Math.max(3, Math.min(11, Math.ceil(width / .38)));
            for (let i = 0; i < count; i++) {
                const slatWidth = Math.min(i % 2 ? .105 : .178, width / count * .75);
                front(u + ((i + .5) / count - .5) * width, center, slatWidth, height, .056, TIMBER);
            }
            front(u, lower + height * .32, width, .045, .028, METAL, -.037);
            break;
        }
        case 5: { // Long, narrow openings punched through a thick screen.
            front(u, lower + height * .19, width, height * .38, .099, TRIM);
            front(u, upper - height * .22, width, height * .44, .099, TRIM);
            const count = Math.ceil(width / .81);
            for (let i = 0; i < count; i++) {
                front(u + ((i + .5) / count - .5) * width, lower + height * .47, .124, height * .21, .090, STONE);
            }
            break;
        }
        case 6: { // Stone upstand with small, open vertical transoms above it.
            const knee = lower + height * .51;
            front(u, (lower + knee) / 2, width, knee - lower, .096, STONE);
            front(u, knee, width - .024, .049, .114, TRIM);
            const count = Math.max(3, Math.min(10, Math.ceil(width / .42)));
            for (let i = 0; i < count; i++) {
                front(u + ((i + .5) / count - .5) * width, (upper + knee) / 2, .041, upper - knee + .012, .045, METAL);
            }
            break;
        }
        case 7: { // Staggered rectangular tablets share a continuous crossbar.
            front(u, center, width, .055, .049, METAL);
            const count = Math.max(3, Math.ceil(width / .68));
            for (let i = 0; i < count; i++) {
                const z = center + (i % 2 ? 1 : -1) * height * .25;
                front(u + ((i + .5) / count - .5) * width, z, width / count * .65, height * .51, .053, TRIM);
            }
            break;
        }
    }
}

function addReturnInfill(box, kind, x, depth, lower, upper) {
    const center = (lower + upper) / 2;
    const height = upper - lower;
    // The top and bottom rails reach into the wall; each insert joins those rails.
    if (kind === 2 || kind === 3) {
        const glass = kind === 2;
        box(x, glass ? center : center - .008, glass ? .039 : .087, glass ? height : height - .002,
            .012, depth - .018, glass ? FROSTED : STONE);
    } else if (kind === 1) {
        box(x, lower + height * .33, .044, .043, -.013, depth, METAL);
        box(x, lower + height * .67, .044, .050, -.013, depth, METAL);
    } else if (kind === 5 || kind === 6) {
        box(x, lower + height * .23 - .004, .082, height * .46 + .008,
            .008, depth - .015, kind === 5 ? TRIM : STONE);
        box(x, (upper + center) / 2, .039, height * .54, depth * .49 - .026, depth * .49 + .026, METAL);
    } else if (kind === 7) {
        box(x, center, .041, .053, -.013, depth, METAL);
        box(x, lower + height * .25, .049, height * .52, depth * .28, depth * .70, TRIM);
    } else {
        const timber = kind === 4;
        const step = timber ? .085 : .025;
        const count = depth > 1.1 ? 3 : 2;
        for (let i = 1; i <= count; i++) {
            const y = depth * i / (count + 1);
            box(x, center, timber ? .055 : .041, height, y - step, y + step, timber ? TIMBER : METAL);
        }
    }
}

export function addBalcony(box, u, base, span, variant) {
    const infill = variant & 7;
    const finish = (variant >> 3) & 3;
    const deep = (variant & 32) !== 0;
    const frame = frames[finish];
    const deckTop = base + .10;
    const depth = deep ? 1.39 : .87;
    const guardDepth = depth - .105;
    const left = u - span / 2 + .118;
    const right = u + span / 2 - .118;
    const opening = right - left;
    const lowRail = deckTop + .108;
    const handrail = deckTop + frame.height;
    const solidBase = infill === 3 || infill === 5 || infill === 6;
    const lower = solidBase ? deckTop - .006 : lowRail + .015;
    const upper = handrail - .018;
    const postBottom = deckTop - .011;
    const postHeight = handrail - postBottom;
    const postCenter = postBottom + postHeight / 2;

    // Front pieces are centred on the railing plane; returns run from it to the wall.
    function front(x, z, width, height, thickness, material, offset = 0) {
        const y = guardDepth + offset;
        box(x, z, width, height, y - thickness / 2, y + thickness / 2, material);
    }

    addDeck(box, u, deckTop, span, depth, deep);
    if (!solidBase) front(u, lowRail, opening, .069, .061, METAL);
    front(u, handrail, opening + frame.post + .016, frame.capHeight, frame.cap, frame.material);
    if (finish === 3) {
        front(u, handrail + .045, opening + frame.post - .012, .033, .073, BRASS);
    }

    for (const x of [left, right]) {
        front(x, postCenter, frame.post, postHeight, frame.postDepth, finish === 2 ? STONE : METAL);
        box(x, lowRail, .052, .062, -.022, guardDepth + .008, METAL);
        box(x, handrail, frame.cap * .92, frame.capHeight - .008, -.030, guardDepth + frame.cap * .36, frame.material);
        if (finish === 1 || finish === 2) {
            const stone = finish === 2;
            front(x, deckTop + .081, frame.post + .030, .159, frame.postDepth + .035, stone ? TRIM : TIMBER);
        } else if (finish === 3) {
            box(x, handrail + .045, .069, .029, -.026, guardDepth + .024, BRASS);
        }
        addReturnInfill(box, infill, x, guardDepth, lower, upper);
    }

    if (infill === 1 || infill === 2) {
        const bays = Math.ceil(opening / 1.28);
        for (let bay = 1; bay < bays; bay++) {
            front(left + bay * opening / bays, postCenter, .056, postHeight, .079, METAL);
        }
    }
    addFrontInfill(front, infill, u, opening, lower, upper);
}
