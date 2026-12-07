import assert from "node:assert/strict";
import test from "node:test";
import { addBalcony } from "../function/facade-balconies.js";
import { addEntry } from "../function/facade-entries.js";
import { addWindow, addWindowTrim } from "../function/facade-windows.js";
import { facadeVariants } from "../function/facades.js";

const VARIANT_COUNT = 64;
const families = [
    {
        name: "window",
        generate: addWindow,
        standard: [3.75, 4.15, 6.4, 2.4],
        compact: [-1.5, 1.2, 2.1, .86],
    },
    {
        name: "window trim",
        generate: (box, u, bottom, top, width, variant) =>
            addWindowTrim(box, u, bottom, top, width, width + 1, variant, false, false),
        standard: [3.75, 4.15, 6.4, 2.4],
        compact: [-1.5, 1.2, 2.1, .86],
    },
    {
        name: "entry",
        generate: addEntry,
        standard: [3.75, 2.9, 2.6],
        compact: [-1.5, 2.1, 1.35],
    },
    {
        name: "balcony",
        generate: addBalcony,
        standard: [3.75, 6.75, 2.6],
        compact: [-1.5, 2.95, 1.3],
    },
];

test("every family can vary independently in the packed building seed", () => {
    const keys = ["window", "entry", "balcony", "trim"];
    keys.forEach((key, i) => {
        for (let variant = 0; variant < VARIANT_COUNT; variant++) {
            const seed = Math.fround(variant << (6 * i));
            assert.deepEqual(facadeVariants(seed), {
                window: 0, entry: 0, balcony: 0, trim: 0, [key]: variant,
            });
        }
    });
    assert.deepEqual(facadeVariants(Math.fround(0xffffff)), {
        window: 63, entry: 63, balcony: 63, trim: 63,
    });
});

function recordVariant(generate, dimensions, variant) {
    const boxes = [];
    generate((u, z, width, height, back, front, material, tone = 0) => {
        boxes.push([u, z, width, height, back, front, material, tone]);
    }, ...dimensions, variant);
    return boxes;
}

function assertValidBoxes(boxes, label) {
    assert.ok(boxes.length > 0, `${label} emitted no geometry`);
    for (const [index, box] of boxes.entries()) {
        const description = `${label}, box ${index}`;
        assert.ok(box.every(Number.isFinite), `${description} has a non-finite field`);
        const [, , width, height, back, front] = box;
        assert.ok(
            width > 0 && height > 0 && front > back,
            `${description} must have positive width, height, and depth`
        );
    }
}

function geometrySignature(boxes) {
    // Compare physical box dimensions and placement at 0.01 mm resolution.
    // Material, tint, emission order, and coincident duplicate boxes do not change the shape.
    const shapes = boxes.map(box => box.slice(0, 6).map(value => Math.round(value * 100_000)).join(","));
    return [...new Set(shapes)].sort().join(";");
}

for (const { name, generate, standard, compact } of families) {
    test(`${name} variants have 64 distinct geometric arrangements at the same dimensions`, () => {
        const signatures = new Map();
        for (let variant = 0; variant < VARIANT_COUNT; variant++) {
            const label = `${name} variant ${variant}`;
            const boxes = recordVariant(generate, standard, variant);
            assertValidBoxes(boxes, label);
            const signature = geometrySignature(boxes);
            assert.ok(
                !signatures.has(signature),
                `${label} duplicates the geometry of variant ${signatures.get(signature)}`
            );
            signatures.set(signature, variant);
        }
        assert.equal(signatures.size, VARIANT_COUNT);
    });

    test(`${name} variants stay valid at compact dimensions and reproduce their boxes`, () => {
        const standardBoxes = [];
        const compactBoxes = [];
        for (let variant = 0; variant < VARIANT_COUNT; variant++) {
            standardBoxes.push(recordVariant(generate, standard, variant));
            const boxes = recordVariant(generate, compact, variant);
            assertValidBoxes(boxes, `${name} compact variant ${variant}`);
            compactBoxes.push(boxes);
        }
        for (let variant = VARIANT_COUNT - 1; variant >= 0; variant--) {
            assert.deepEqual(
                recordVariant(generate, standard, variant), standardBoxes[variant],
                `${name} standard variant ${variant} changed between calls`
            );
            assert.deepEqual(
                recordVariant(generate, compact, variant), compactBoxes[variant],
                `${name} compact variant ${variant} changed between calls`
            );
        }
    });
}
