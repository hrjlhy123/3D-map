import { marked } from "../node_modules/marked/lib/marked.esm.js";
import DOMPurify from "../node_modules/dompurify/dist/purify.es.mjs";

marked.setOptions({
    gfm: true,
    breaks: true,
});

const messages = document.getElementById("messages");
messages.scrollTop = messages.scrollHeight;

const video = document.getElementById("sourceSplash");
const canvas = document.getElementById("rippleCanvas");
const stage = document.querySelector(".ripple-stage");
const blob = document.querySelector(".blob");

const blobMotionState = {
    kickTimer: 0,
    rateRafId: 0,
};

const easeInCubic = (t) => t * t * t;
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

const ctx = canvas.getContext("2d", { willReadFrequently: true });
const offCanvas = document.createElement("canvas");
const offCtx = offCanvas.getContext("2d", { willReadFrequently: true });

const splashState = {
    active: false,
    rafId: 0,
    fadeTimer: 0,
    kickTimer: 0,
};

const FLOOR = 22;
const GAMMA = 1.25;

function syncBuffers() {
    const w = video.videoWidth || 640;
    const h = video.videoHeight || 360;

    canvas.width = w;
    canvas.height = h;
    offCanvas.width = w;
    offCanvas.height = h;
}

function clearSplash() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    stage.classList.remove("is-visible", "is-fading");
}

function stopSplash() {
    splashState.active = false;

    if (splashState.rafId) {
        cancelAnimationFrame(splashState.rafId);
        splashState.rafId = 0;
    }

    clearTimeout(splashState.fadeTimer);
    splashState.fadeTimer = 0;

    clearTimeout(splashState.kickTimer);
    splashState.kickTimer = 0;

    stopBlobRateTween();

    video.pause();
    video.currentTime = 0;
    clearSplash();
}

function drawSplashFrame() {
    if (!splashState.active) return;

    if (video.paused || video.ended || video.readyState < 2) {
        splashState.rafId = requestAnimationFrame(drawSplashFrame);
        return;
    }

    offCtx.drawImage(video, 0, 0, offCanvas.width, offCanvas.height);

    const frame = offCtx.getImageData(0, 0, offCanvas.width, offCanvas.height);
    const data = frame.data;

    for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];

        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;

        let a = (luma - FLOOR) / (255 - FLOOR);
        a = Math.max(0, Math.min(1, a));
        a = Math.pow(a, GAMMA);

        const alpha255 = Math.round(a * 255);

        data[i] = 255;
        data[i + 1] = 255;
        data[i + 2] = 255;
        data[i + 3] = alpha255;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.putImageData(frame, 0, 0);

    splashState.rafId = requestAnimationFrame(drawSplashFrame);
}

function getBlobMorphAnimation() {
    if (!blob) return null;
    const anims = blob.getAnimations();
    return anims.find((anim) => anim.animationName === "morphA") || anims[0] || null;
}

function stopBlobRateTween() {
    if (blobMotionState.rateRafId) {
        cancelAnimationFrame(blobMotionState.rateRafId);
        blobMotionState.rateRafId = 0;
    }
}

function tweenBlobPlaybackRate(toRate, duration, easing, onDone) {
    const anim = getBlobMorphAnimation();
    if (!anim) return;

    stopBlobRateTween();

    const fromRate = anim.playbackRate || 1;
    const startTime = performance.now();

    const step = (now) => {
        const t = Math.min(1, (now - startTime) / duration);
        const k = easing(t);

        anim.playbackRate = fromRate + (toRate - fromRate) * k;

        if (t < 1) {
            blobMotionState.rateRafId = requestAnimationFrame(step);
        } else {
            blobMotionState.rateRafId = 0;
            anim.playbackRate = toRate;
            onDone?.();
        }
    };

    blobMotionState.rateRafId = requestAnimationFrame(step);
}

function kickBlobMotion() {
    tweenBlobPlaybackRate(10, 500, easeInCubic, () => {
        tweenBlobPlaybackRate(1, 6000, easeOutCubic);
    });
}

function getSplashKickDelayMs(x, y) {
    const bodyWidth = document.documentElement.clientWidth;
    const bodyHeight = document.documentElement.clientHeight;

    const nearestEdgeDist = Math.min(x, bodyWidth - x, y, bodyHeight - y);
    const maxDist = Math.min(bodyWidth, bodyHeight) / 2;
    const t = Math.max(0, Math.min(1, nearestEdgeDist / maxDist));

    return Math.round(t * 500);
}

function playSplashAt({ x, y, size }) {
    syncBuffers();

    if (splashState.rafId) {
        cancelAnimationFrame(splashState.rafId);
        splashState.rafId = 0;
    }

    clearTimeout(splashState.fadeTimer);
    clearTimeout(splashState.kickTimer);

    splashState.active = true;

    stage.style.setProperty("--splash-x", `${x}px`);
    stage.style.setProperty("--splash-y", `${y}px`);
    stage.style.setProperty("--splash-w", `${size}px`);

    stage.classList.remove("is-fading");
    stage.classList.add("is-visible");

    video.pause();
    video.currentTime = 0;

    const kickDelay = getSplashKickDelayMs(x, y);

    splashState.kickTimer = setTimeout(() => {
        kickBlobMotion();
    }, kickDelay);

    video.play().then(() => {
        drawSplashFrame();
    }).catch((err) => {
        console.log("Splash video play blocked or delayed:", err);
    });
}

video.addEventListener("loadedmetadata", syncBuffers);

video.addEventListener("ended", () => {
    stage.classList.add("is-fading");
    splashState.fadeTimer = setTimeout(() => {
        stopSplash();
    }, 150);
});

window.spawnSplashAt = ({ x, y, size }) => {
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        playSplashAt({ x, y, size });
    }
};

// ===== Chat composer =====
const composerInput = document.getElementById("composerInput");
const sendBtn = document.getElementById("sendBtn");
const transcript = document.getElementById("transcript");
const starterPrompts = document.getElementById("starterPrompts");
const buildingAttachment = document.getElementById("buildingAttachment");
const closeChat = document.getElementById("closeChat");

const mapWindow = window.parent;
const isEmbedded = mapWindow !== window;
const maxDashboardItems = 4;
const attachmentStatus = document.getElementById("attachmentStatus");
const pendingDashboardItems = new Map();
let dashboardItemId = 0;
let attachedBuilding = null;
let ragRequestPending = false;

function safePlainText(raw) {
    return String(raw ?? "")
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
        .trim();
}

function renderMarkdownInto(element, markdownText) {
    element.innerHTML = DOMPurify.sanitize(marked.parse(markdownText), {
        USE_PROFILES: { html: true },
    });
    element.classList.add("markdown-body");

    element.querySelectorAll("a[href]").forEach((link) => {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
    });
}

function closeAssistant() {
    if (!isEmbedded || !mapWindow.document.getElementById("chat")?.classList.contains("open")) {
        return;
    }
    mapWindow.document.getElementById("chatBtn")?.click();
}

if (isEmbedded) {
    closeChat.hidden = false;
}

closeChat.addEventListener("click", closeAssistant);
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.isComposing) closeAssistant();
});

function focusComposer() {
    composerInput.focus({ preventScroll: true });
    const range = document.createRange();
    range.selectNodeContents(composerInput);
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
}

function insertAtCaret(node) {
    const selection = window.getSelection();
    if (!selection.rangeCount || !composerInput.contains(selection.getRangeAt(0).commonAncestorContainer)) {
        focusComposer();
    }

    const range = selection.getRangeAt(0);
    range.deleteContents();
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    composerInput.focus();
}

function getComposerText() {
    const clone = composerInput.cloneNode(true);
    clone.querySelectorAll(".inline-dashboard-token").forEach((token) => token.remove());
    clone.querySelectorAll("div, br").forEach((lineBreak) => {
        lineBreak.before(document.createTextNode("\n"));
    });
    return safePlainText(clone.textContent);
}

document.querySelectorAll("[data-prompt]").forEach((button) => {
    button.addEventListener("click", () => {
        const prompt = button.dataset.prompt;
        const draft = getComposerText();
        if (!draft.endsWith(prompt)) {
            composerInput.append(document.createTextNode(draft ? "\n" + prompt : prompt));
        }
        focusComposer();
    });
});

composerInput.addEventListener("paste", (event) => {
    event.preventDefault();
    const text = event.clipboardData?.getData("text/plain");
    if (text) insertAtCaret(document.createTextNode(text));
});

composerInput.addEventListener("drop", (event) => event.preventDefault());

function sanitizeDashboardItem(raw) {
    if (!raw || typeof raw !== "object") return null;

    const key = safePlainText(raw.key).slice(0, 80);
    if (raw.kind === "kpi") {
        const title = safePlainText(raw.title).slice(0, 80);
        const value = safePlainText(raw.value).slice(0, 80);
        return title && value ? { kind: "kpi", key, title, value, simulated: true } : null;
    }

    if (raw.kind !== "chart" || !Array.isArray(raw.labels) || !Array.isArray(raw.values) ||
        raw.labels.length !== raw.values.length || raw.labels.length === 0) {
        return null;
    }

    const label = safePlainText(raw.label).slice(0, 80);
    if (!label) return null;

    return {
        kind: "chart",
        key,
        label,
        labels: raw.labels.map((entry) => safePlainText(entry).slice(0, 80)),
        values: raw.values.map((value) => Number.isFinite(value) ? value : null),
        unit: safePlainText(raw.unit).slice(0, 40),
        simulated: true,
    };
}

function readDashboardItems() {
    return Array.from(composerInput.querySelectorAll(".inline-dashboard-token"))
        .map((token) => pendingDashboardItems.get(token.dataset.dashboardItemId))
        .filter(Boolean);
}

function clearRemovedDashboardItems() {
    const activeIds = new Set(Array.from(composerInput.querySelectorAll(".inline-dashboard-token"),
        (token) => token.dataset.dashboardItemId));
    for (const id of pendingDashboardItems.keys()) {
        if (!activeIds.has(id)) pendingDashboardItems.delete(id);
    }
    if (activeIds.size < maxDashboardItems) attachmentStatus.textContent = "";
}

function dashboardItemTitle(item) {
    return item.kind === "chart" ? item.label : item.title;
}

function dashboardItemSummary(item) {
    return item.kind === "chart" ? item.labels.length + " data points" : item.value;
}

function createComposerToken(tokenTitle, summary, removeToken) {
    const wrapper = document.createElement("span");
    wrapper.className = "inline-dashboard-token";
    wrapper.contentEditable = "false";

    const title = document.createElement("span");
    title.className = "inline-dashboard-token-title";
    title.textContent = tokenTitle;
    wrapper.append(title);

    if (summary) {
        const value = document.createElement("span");
        value.className = "inline-dashboard-token-value";
        value.textContent = summary;
        wrapper.append(value);
    }

    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", "Remove " + tokenTitle);
    remove.addEventListener("click", removeToken);
    wrapper.append(remove);
    return wrapper;
}

function insertDashboardTokenAtCaret(raw) {
    const item = sanitizeDashboardItem(raw);
    if (!item) return false;
    if (readDashboardItems().length >= maxDashboardItems) {
        attachmentStatus.textContent = "Four dashboard items attached. Remove one to add another.";
        return false;
    }

    const id = String(++dashboardItemId);
    const wrapper = createComposerToken(dashboardItemTitle(item), dashboardItemSummary(item), () => {
        wrapper.remove();
        clearRemovedDashboardItems();
        focusComposer();
    });

    wrapper.dataset.dashboardItemId = id;
    pendingDashboardItems.set(id, item);
    insertAtCaret(wrapper);
    insertAtCaret(document.createTextNode(" "));
    clearRemovedDashboardItems();
    return true;
}

composerInput.addEventListener("input", clearRemovedDashboardItems);

function buildingKey(building) {
    return safePlainText(building?.buildingId ?? building?.osmId ?? building?.gpuId);
}

function buildingTitle(building) {
    const osmId = safePlainText(building.osmId);
    return osmId ? "Building · OSM " + osmId : "Building · " + buildingKey(building);
}

function clearBuildingAttachment() {
    attachedBuilding = null;
    buildingAttachment.hidden = true;
    buildingAttachment.replaceChildren();
}

function insertBuildingAttachment(building) {
    if (!building || typeof building !== "object" || !buildingKey(building)) return false;
    if (buildingKey(building) === buildingKey(attachedBuilding)) return true;

    attachedBuilding = { ...building };
    const token = createComposerToken(buildingTitle(attachedBuilding), "", () => {
        clearBuildingAttachment();
        focusComposer();
    });
    token.classList.add("inline-building-token");
    buildingAttachment.replaceChildren(token);
    buildingAttachment.hidden = false;
    return true;
}

function createAttachmentBubble(attachmentTitle, summary = "") {
    const chip = document.createElement("div");
    chip.className = "dashboard-card-chip";

    const title = document.createElement("div");
    title.className = "dashboard-card-chip-title";
    title.textContent = attachmentTitle;
    chip.append(title);

    if (summary) {
        const value = document.createElement("div");
        value.className = "dashboard-card-chip-value";
        value.textContent = summary;
        chip.append(value);
    }
    return chip;
}

function appendMessage({ direction = "outgoing", text = "", items = [], building = null, markdown = false }) {
    const row = document.createElement("div");
    row.className = "row " + direction;

    const bubble = document.createElement("div");
    bubble.className = "bubble";

    if (text) {
        const content = document.createElement("div");
        content.className = "message-text";
        if (markdown) renderMarkdownInto(content, text);
        else content.textContent = text;
        bubble.appendChild(content);
    }

    if (building) bubble.appendChild(createAttachmentBubble(buildingTitle(building)));
    items.forEach((item) => bubble.appendChild(createAttachmentBubble(
        dashboardItemTitle(item),
        dashboardItemSummary(item) + " · Simulated data"
    )));

    const time = document.createElement("div");
    time.className = "time";
    time.textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    bubble.appendChild(time);
    row.appendChild(bubble);
    transcript.appendChild(row);
    messages.scrollTop = messages.scrollHeight;

    return row;
}

const isLocalDevelopment = ["localhost", "127.0.0.1"].includes(window.location.hostname);
const ragApiUrl = isLocalDevelopment ? "http://127.0.0.1:3007/api/rag" : "/3D-map/api/rag";

function numericContext(value) {
    return Number.isFinite(value) ? value : null;
}

async function requestRagReply(question, items, building) {
    ragRequestPending = true;
    sendBtn.disabled = true;
    sendBtn.setAttribute("aria-busy", "true");

    const pending = appendMessage({ direction: "incoming", text: "Working on your request…" });
    pending.classList.add("thinking-row");

    try {
        const response = await fetch(ragApiUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                question,
                dashboardContext: {
                    simulated: true,
                    cards: items.filter((item) => item.kind === "kpi"),
                    charts: items.filter((item) => item.kind === "chart"),
                },
                mapContext: {
                    bbox: mapWindow.currentMapBbox ?? null,
                    bboxMeaning: "Initial data coverage requested from the building server.",
                    camera: {
                        distanceMeters: numericContext(mapWindow.currentCameraDistanceMeters),
                        pitchRadians: numericContext(mapWindow.pitch),
                        zoomType: "camera-distance",
                        distanceMeaning: "Larger values mean farther from the map; smaller values mean closer.",
                    },
                    selectedBuilding: building,
                },
            }),
        });

        if (!response.ok) throw new Error("Assistant request returned HTTP " + response.status);

        const result = await response.json();
        pending.remove();
        appendMessage({
            direction: "incoming",
            text: safePlainText(result.answer) || "No answer was returned. You can try asking again.",
            markdown: true,
        });
    } catch (error) {
        console.error("Assistant request failed:", error);
        pending.remove();
        appendMessage({
            direction: "incoming",
            text: "The assistant couldn’t respond. Please try sending your question again.",
        });
    } finally {
        ragRequestPending = false;
        sendBtn.disabled = false;
        sendBtn.removeAttribute("aria-busy");
    }
}

function sendCurrentMessage() {
    if (ragRequestPending) return;

    const text = getComposerText();
    const items = readDashboardItems();
    const building = attachedBuilding;
    if (!text && items.length === 0 && !building) return;

    let question = text;
    if (!question) {
        if (building && items.length > 0) {
            question = "What does the map show about the attached building? Summarize the attached simulated dashboard data separately.";
        } else if (building) {
            question = "What does the map show about the attached building?";
        } else {
            question = "Please explain the attached simulated dashboard data.";
        }
    }

    starterPrompts.hidden = true;
    appendMessage({ text, items, building });
    composerInput.replaceChildren();
    pendingDashboardItems.clear();
    clearBuildingAttachment();
    attachmentStatus.textContent = "";
    void requestRagReply(question, items, building);
}

sendBtn.addEventListener("click", sendCurrentMessage);
composerInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendCurrentMessage();
    }
});

window.focusComposer = focusComposer;
window.insertDashboardCardToken = insertDashboardTokenAtCaret;
window.insertBuildingAttachment = insertBuildingAttachment;
window.appendIncomingMessage = ({ text = "" }) => {
    appendMessage({ direction: "incoming", text: safePlainText(text) });
};

if (isEmbedded) mapWindow.dispatchEvent(new Event("dashboard-token-ready"));
