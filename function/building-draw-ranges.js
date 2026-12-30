const MAX_PARTS = 64;
const MAX_SPAN = 400;
const MAX_DRAWS = 384;

// gl-matrix is column-major. WebGPU clips x/y to [-w, w] and z to [0, w].
function extractPlanes(matrix, planes) {
    for (let i = 0; i < 4; i++) {
        const column = 4 * i;
        const x = matrix[column], y = matrix[column + 1];
        const z = matrix[column + 2], w = matrix[column + 3];
        planes[i] = w + x;
        planes[4 + i] = w - x;
        planes[8 + i] = w + y;
        planes[12 + i] = w - y;
        planes[16 + i] = z;
        planes[20 + i] = w - z;
    }
}

function visible(batch, planes) {
    if (batch.unbounded) return true;
    for (let i = 0; i < planes.length; i += 4) {
        // Only reject a batch if even its most favourable corner is outside.
        const x = planes[i], y = planes[i + 1], z = planes[i + 2];
        const distance = x * (x < 0 ? batch.minX : batch.maxX)
            + y * (y < 0 ? batch.minY : batch.maxY)
            + (z > 0 ? z * batch.height : 0) + planes[i + 3];
        if (distance < -batch.margin) return false;
    }
    return true;
}

// Batches follow upload order, so culling never needs to copy or reorder
// indices. Both the colour pass and picking reuse the same visibility list.
export class BuildingDrawRanges {
    batches = [];
    planes = new Float64Array(24);
    ranges = new Uint32Array(256);
    drawCount = 0;
    visibleIndexCount = 0;
    total = 0;

    add(bounds, height, countIndices) {
        if (!Number.isSafeInteger(countIndices) || countIndices <= 0) return;
        const unbounded = !bounds || !Number.isFinite(height) || height < 0 ||
            !Number.isFinite(bounds[0]) || !Number.isFinite(bounds[1]) ||
            !Number.isFinite(bounds[2]) || !Number.isFinite(bounds[3]) ||
            bounds[0] > bounds[2] || bounds[1] > bounds[3];
        let batch = this.batches[this.batches.length - 1];
        if (!batch || batch.unbounded !== unbounded || batch.parts >= MAX_PARTS ||
            (batch.parts >= 16 && (batch.maxX - batch.minX > MAX_SPAN || batch.maxY - batch.minY > MAX_SPAN))) {
            batch = {
                first: this.total, count: 0, parts: 0, unbounded,
                minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity,
                height: 0, margin: 0,
            };
            this.batches.push(batch);
        }
        if (!unbounded) {
            batch.minX = Math.min(batch.minX, bounds[0]);
            batch.minY = Math.min(batch.minY, bounds[1]);
            batch.maxX = Math.max(batch.maxX, bounds[2]);
            batch.maxY = Math.max(batch.maxY, bounds[3]);
            batch.height = Math.max(batch.height, height);
            // Allow for Float32 vertex and matrix rounding at city scale.
            batch.margin = 1e-6 * (1 + Math.max(-batch.minX, batch.maxX)
                + Math.max(-batch.minY, batch.maxY) + batch.height);
        }
        batch.parts++;
        batch.count += countIndices;
        this.total += countIndices;
        // Conservative fallback while the camera or streaming batch is pending.
        this.ranges[0] = 0;
        this.ranges[1] = this.total;
        this.drawCount = 1;
        this.visibleIndexCount = this.total;
    }

    update(viewProjection) {
        extractPlanes(viewProjection, this.planes);
        if (this.ranges.length < this.batches.length * 2) {
            this.ranges = new Uint32Array(this.batches.length * 4);
        }
        const ranges = this.ranges;
        let used = 0;
        for (const batch of this.batches) {
            if (!visible(batch, this.planes)) continue;
            if (used && ranges[used - 2] + ranges[used - 1] === batch.first) {
                ranges[used - 1] += batch.count;
            } else {
                ranges[used++] = batch.first;
                ranges[used++] = batch.count;
            }
        }

        // Highly fragmented tiles can cost more CPU time to submit than GPU
        // time to draw. Bridge gaps in that case, keeping every visible index.
        const stride = 2 * Math.ceil(used / (2 * MAX_DRAWS));
        this.drawCount = 0;
        this.visibleIndexCount = 0;
        for (let i = 0; i < used; i += stride) {
            const last = Math.min(i + stride, used) - 2;
            const first = ranges[i];
            const count = ranges[last] + ranges[last + 1] - first;
            ranges[2 * this.drawCount] = first;
            ranges[2 * this.drawCount + 1] = count;
            this.drawCount++;
            this.visibleIndexCount += count;
        }
    }

    includes(first, end) {
        if (end <= first) return false;
        let low = 0, high = this.drawCount;
        while (low < high) {
            const midpoint = (low + high) >> 1;
            const offset = this.ranges[midpoint * 2];
            if (offset + this.ranges[midpoint * 2 + 1] <= first) low = midpoint + 1;
            else high = midpoint;
        }
        return low < this.drawCount && this.ranges[low * 2] <= first &&
            this.ranges[low * 2] + this.ranges[low * 2 + 1] >= end;
    }

    draw(pass) {
        for (let i = 0; i < this.drawCount * 2; i += 2) {
            pass.drawIndexed(this.ranges[i + 1], 1, this.ranges[i]);
        }
    }
}
