const WINDOW_MS = 400;
const PAUSE_MS = 200;
const GESTURE_GAP_MS = 8000;
const RECOVERY_WINDOWS = 12;
const RECOVERY_MS = 34;

// Feed only active frames after streaming. An explicit reset starts a new
// observation period without changing the user's current rendering quality.
export function createAdaptiveQuality(initialLevel = 2) {
    let level = Number.isFinite(initialLevel) ? Math.max(0, Math.min(3, Math.round(initialLevel))) : 2;
    let previous = null;
    let pausedAt = null;
    let elapsed = 0, costTotal = 0, frames = 0;
    let stressedWindows = 0, healthyWindows = 0;
    let promotionTrial = 0, recoveryWindows = RECOVERY_WINDOWS;

    function reset() {
        previous = null;
        pausedAt = null;
        elapsed = costTotal = frames = 0;
        stressedWindows = healthyWindows = 0;
    }

    // Keep completed work from nearby gestures. The pause itself never enters
    // the timing window, and a long idle period discards the stale samples.
    function pause(now) {
        if (previous === null) return;
        pausedAt = now;
        previous = null;
    }

    function sample(now, frameMs, renderMs = 0) {
        if (!Number.isFinite(now) || !Number.isFinite(frameMs) || !Number.isFinite(renderMs) ||
            frameMs <= 0 || renderMs < 0 || frameMs >= PAUSE_MS || renderMs >= PAUSE_MS) {
            reset();
            return level;
        }
        if (previous === null) {
            if (pausedAt !== null && (now <= pausedAt || now - pausedAt >= GESTURE_GAP_MS)) reset();
            pausedAt = null;
            previous = now;
            return level;
        }
        if (now <= previous || now - previous >= PAUSE_MS ||
            now - previous > 2.5 * frameMs) {
            reset();
            previous = now;
            return level;
        }

        // Count active time, not missed frames between sporadic redraws. A
        // 120 Hz and a 60 Hz monitor therefore need the same healthy duration.
        const active = Math.min(frameMs, now - previous);
        previous = now;
        elapsed += active;
        costTotal += Math.max(frameMs, renderMs);
        frames++;
        if (elapsed < WINDOW_MS) return level;

        // A 60 Hz display can alternate 33 and 50 ms frames around 25 fps.
        // Judge the whole interval and retain detail throughout the target band.
        const averageMs = costTotal / frames;
        const demoteMs = level === 1 ? 42 : 41;
        stressedWindows = averageMs > demoteMs ? stressedWindows + 1 : 0;
        healthyWindows = averageMs <= RECOVERY_MS ? healthyWindows + 1 : 0;
        elapsed = costTotal = frames = 0;

        if (level > 0 && stressedWindows >= 2) {
            level--;
            // A promotion that immediately overloads the device should not
            // be retried every few seconds while the same scene is visible.
            recoveryWindows = promotionTrial > 0
                ? Math.min(4 * RECOVERY_WINDOWS, recoveryWindows * 2) : RECOVERY_WINDOWS;
            promotionTrial = 0;
            reset();
        } else if (level < 3 && healthyWindows >= recoveryWindows) {
            level++;
            // Include the first mixed window while new resources settle.
            promotionTrial = 5;
            reset();
        } else if (promotionTrial > 0) {
            promotionTrial--;
            if (promotionTrial === 0) recoveryWindows = RECOVERY_WINDOWS;
        }
        return level;
    }

    return { get level() { return level; }, sample, pause, reset };
}
