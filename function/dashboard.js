const lineCtx = document.getElementById('lineChart');
const barCtx = document.getElementById('barChart');
const donutCtx = document.getElementById('donutChart');

const chartMetrics = [
  { canvas: lineCtx, key: 'monthly_price_trend', label: 'Monthly Price Trend ($M)', shortLabel: 'Price ($M)', unit: 'million USD' },
  { canvas: barCtx, key: 'listings_by_category', label: 'Listings by Category', shortLabel: 'Listings', unit: 'listings' },
  { canvas: donutCtx, key: 'property_type_distribution', label: 'Property Type Distribution (%)', shortLabel: 'Types (%)', unit: '%' }
];

for (const metric of chartMetrics) {
  const plot = document.createElement('div');
  plot.className = 'dashboard-chart-plot';
  metric.box = metric.canvas.parentElement;
  metric.box.append(plot);
  plot.append(metric.canvas);
}

Chart.defaults.color = '#415e75';
Chart.defaults.font.family = 'Arial, sans-serif';

const chartBlue = '#437fac';
const chartGrid = 'rgba(82, 119, 146, .18)';
const distributionPalette = ['#417aa8', '#6f9cbe', '#9ebcd2', '#c5d7e5'];
const listingCategories = ['Residential', 'Commercial', 'Office', 'Industrial', 'Land'];
const chartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  animation: false
};
const tooltip = {
  backgroundColor: '#21425d',
  titleColor: '#fff',
  bodyColor: '#f0f7ff',
  cornerRadius: 8,
  padding: 10
};

function priceAreaFill({ chart }) {
  const { chartArea, ctx } = chart;
  if (!chartArea) return 'rgba(75, 139, 184, .14)';
  const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
  gradient.addColorStop(0, 'rgba(75, 139, 184, .36)');
  gradient.addColorStop(1, 'rgba(75, 139, 184, .02)');
  return gradient;
}

const lineChart = new Chart(lineCtx, {
  type: 'line',
  data: {
    labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'],
    datasets: [{
      label: 'Average price',
      data: [],
      borderColor: chartBlue,
      backgroundColor: priceAreaFill,
      tension: 0.34,
      fill: true,
      pointRadius: 3,
      pointHoverRadius: 5,
      pointHitRadius: 7,
      pointBackgroundColor: chartBlue,
      pointBorderColor: '#f4f9ff',
      pointBorderWidth: 1.25,
      borderWidth: 2.25
    }]
  },
  options: {
    ...chartOptions,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        ...tooltip,
        displayColors: false,
        callbacks: {
          label: ({ parsed }) => `$${parsed.y.toFixed(2)} million`
        }
      }
    },
    scales: {
      x: {
        offset: true,
        grid: { display: false },
        border: { display: false },
        ticks: { autoSkip: false, maxRotation: 0, font: { size: 11 } }
      },
      y: {
        min: 0,
        max: 10,
        grid: { color: chartGrid, drawTicks: false },
        border: { display: false },
        ticks: {
          stepSize: 2.5,
          padding: 6,
          font: { size: 10 },
          callback: value => `$${value}M`
        }
      }
    }
  }
});

const listingValueLabels = {
  id: 'listingValueLabels',
  defaults: { fontSize: 11 },
  afterDatasetsDraw(chart, _args, { fontSize }) {
    const { ctx } = chart;
    const dataset = chart.data.datasets[0];
    ctx.save();
    ctx.fillStyle = '#2d4c65';
    ctx.font = `600 ${fontSize}px Arial, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const [index, bar] of chart.getDatasetMeta(0).data.entries()) {
      ctx.fillText(String(dataset.data[index]), bar.x + 5, bar.y);
    }
    ctx.restore();
  }
};

const barChart = new Chart(barCtx, {
  type: 'bar',
  plugins: [listingValueLabels],
  data: {
    labels: listingCategories,
    datasets: [{
      label: 'Listings',
      data: [],
      backgroundColor: '#78a7c8',
      hoverBackgroundColor: chartBlue,
      borderRadius: 5,
      borderSkipped: false,
      categoryPercentage: 0.82,
      barPercentage: 0.78,
      maxBarThickness: 14
    }]
  },
  options: {
    ...chartOptions,
    indexAxis: 'y',
    layout: { padding: { right: 28 } },
    plugins: {
      legend: { display: false },
      listingValueLabels: { fontSize: 11 },
      tooltip: {
        ...tooltip,
        displayColors: false,
        callbacks: { label: ({ parsed }) => `${parsed.x} listings` }
      }
    },
    scales: {
      x: {
        min: 0,
        max: 150,
        grid: { color: chartGrid, drawTicks: false },
        border: { display: false },
        ticks: { stepSize: 50, padding: 4, font: { size: 10 } }
      },
      y: {
        grid: { display: false, drawTicks: false },
        border: { display: false },
        ticks: { autoSkip: false, padding: 5, font: { size: 10 } }
      }
    }
  }
});

function formatShare(value) {
  return `${Number(value.toFixed(1))}%`;
}

const donutChart = new Chart(donutCtx, {
  type: 'doughnut',
  data: {
    labels: ['Residential', 'Commercial', 'Office', 'Other'],
    datasets: [{
      data: [],
      backgroundColor: distributionPalette,
      borderWidth: 0,
      hoverOffset: 3,
      spacing: 2
    }]
  },
  options: {
    ...chartOptions,
    cutout: '65%',
    radius: '91%',
    plugins: {
      legend: { display: false },
      tooltip: {
        ...tooltip,
        callbacks: { label: ({ label, raw }) => `${label}: ${formatShare(raw)}` }
      }
    }
  }
});

const distributionLegend = document.createElement('ul');
distributionLegend.className = 'dashboard-distribution-legend';
distributionLegend.setAttribute('aria-hidden', 'true');
donutCtx.parentElement.before(distributionLegend);
chartMetrics.find(({ canvas }) => canvas === donutCtx).box.classList.add('dashboard-distribution');
const distributionLegendValues = donutChart.data.labels.map((label, index) => {
  const row = document.createElement('li');
  const swatch = document.createElement('span');
  swatch.className = 'dashboard-legend-swatch';
  swatch.style.backgroundColor = distributionPalette[index];
  const name = document.createElement('span');
  name.className = 'dashboard-legend-label';
  name.textContent = label;
  const value = document.createElement('strong');
  value.textContent = '—';
  row.append(swatch, name, value);
  distributionLegend.append(row);
  return value;
});

function setDashboardThumbMode(mode) {
  document.body.classList.toggle('dashboard-thumb-mode', mode);
  lineChart.options.scales.y.display = !mode;
  lineChart.options.scales.x.ticks.font.size = mode ? 9 : 11;
  lineChart.data.datasets[0].pointRadius = mode ? 2 : 3;
  barChart.options.scales.x.display = !mode;
  barChart.options.scales.y.ticks.font.size = mode ? 9 : 10;
  barChart.options.plugins.listingValueLabels.fontSize = mode ? 9 : 11;
  barChart.data.datasets[0].maxBarThickness = mode ? 8 : 14;
  for (const chart of chartInstances) chart.update('none');
}

const panelLeftBottom = document.querySelector('.panel_left_bottom');
const panelRightTop = document.querySelector('.panel_right_top');
const kpiCards = Array.from(document.querySelectorAll('.kpi_card'));
const window_chat = document.getElementById('chat');
const chatFrame = window_chat.querySelector('iframe');
const pendingChatItems = [];

function setChatOpen(open) {
  if (window_chat.classList.contains('open') === open) return;

  const trigger = document.activeElement;
  panelLeftBottom.classList.toggle('layout_2', open);
  setDashboardThumbMode(open);
  const chartPanel = open ? panelLeftBottom : panelRightTop;
  for (const { box } of chartMetrics) {
    chartPanel.append(box);
  }
  window_chat.classList.toggle('open', open);
  window.dispatchEvent(new CustomEvent('chat-visibility', { detail: { open, trigger } }));
  window.setOrbitMode?.(open);
  if (open) flushChatItems();

  requestAnimationFrame(() => {
    lineChart.resize();
    barChart.resize();
    donutChart.resize();
  });
}

document.getElementById('chatBtn').addEventListener('click', () => {
  setChatOpen(!window_chat.classList.contains('open'));
});

function flushChatItems() {
  const insertToken = chatFrame.contentWindow?.insertDashboardCardToken;
  if (!window_chat.classList.contains('open') || typeof insertToken !== 'function') return;
  if (pendingChatItems.length) {
    for (const item of pendingChatItems.splice(0)) insertToken(item);
    window.dispatchEvent(new Event('dashboard-attachment-result'));
  }
}

function attachDashboardItem(item) {
  if (!item) return;
  pendingChatItems.push(item);
  setChatOpen(true);
  flushChatItems();
}

window.addEventListener('dashboard-token-ready', flushChatItems);
chatFrame.addEventListener('load', flushChatItems);

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

// 同一个 zoom 会得到稳定的“伪随机”，不会每帧乱闪
function hash01(seed) {
  const x = Math.sin(seed * 12.9898) * 43758.5453123;
  return x - Math.floor(x);
}

const DASHBOARD_ZOOM_RANGE = {
  min: 20,
  max: 400
};

function zoomToT(zoom) {
  const t = (zoom - DASHBOARD_ZOOM_RANGE.min) /
    (DASHBOARD_ZOOM_RANGE.max - DASHBOARD_ZOOM_RANGE.min);
  return clamp(t, 0, 1);
}

function buildDashboardDataFromZoom(zoom) {
  const t = zoomToT(zoom);

  // ===== KPI：zoom 越大，数值越大 =====
  const base = Math.round(Math.PI * zoom * zoom);
  const jitter = (metric) => 1 + (hash01(base + metric * 7.13) - 0.5) * 0.04;
  const kpi = {
    totalPropertyValue: base * 1200 * jitter(1),
    averagePropertyPrice: (900000 - 250000 * clamp((base - 7854) / (1170220467 - 7854), 0, 1)) * jitter(2),
    totalRentalRevenue: base * 260 * jitter(3),
    maintenanceCost: base * 95 * jitter(4)
  };

  // ===== Line：平滑上升 + 少量假波动 =====
  const lineBase = lerp(2.4, 5.8, t);
  const lineData = Array.from({ length: 6 }, (_, i) => {
    const drift = i * lerp(0.22, 0.42, t);
    const wave = (hash01(zoom * 0.17 + i * 7.13) - 0.5) * 0.45;
    return +(lineBase + drift + wave).toFixed(2);
  });

  // ===== Bar：zoom 越大总体越高，但每类增幅不同 =====
  const barData = [
    lerp(45, 130, t),
    lerp(30, 95, t),
    lerp(22, 72, t),
    lerp(18, 58, t),
    lerp(10, 38, t)
  ].map((v, i) => {
    const wobble = (hash01(zoom * 0.09 + i * 11.7) - 0.5) * 6;
    return Math.round(v + wobble);
  });

  // ===== Donut：占比也变化，但总和保持 100 =====
  let residential = lerp(30, 52, t);
  let commercial = lerp(28, 22, t);
  let office = lerp(22, 16, t);
  let other = 100 - residential - commercial - office;

  residential = +residential.toFixed(1);
  commercial = +commercial.toFixed(1);
  office = +office.toFixed(1);
  other = +(100 - residential - commercial - office).toFixed(1);

  return {
    t,
    kpi,
    lineData,
    barData,
    donutData: [residential, commercial, office, other]
  };
}

// Dashboard

const compactUnits = ['', 'K', 'M', 'B', 'T'];

function formatCompactParts(value) {
  let scaled = value;
  let unitIndex = 0;
  while (Math.abs(scaled) >= 999.995 && unitIndex < compactUnits.length - 1) {
    scaled /= 1000;
    unitIndex += 1;
  }
  return { numberText: scaled.toFixed(2), unitText: compactUnits[unitIndex] };
}

class RollingKPI {
  constructor(el) {
    this.el = el;
    this.value = "";
    this.nodes = [];
    this.running = false;
    this.rafId = null;
    this.lastTs = 0;

    this.setValue('—', false);
  }

  createStatic(char, extraClass = "") {
    const node = document.createElement("span");
    node.className = `kpi_static ${extraClass}`.trim();
    node.textContent = char;
    node.dataset.type = "static";
    return node;
  }

  applyDigitPosition(state) {
    state.track.style.transform = `translateY(${-state.pos * 1.2}em)`;
  }

  buildFromString(str) {
    this.el.innerHTML = "";
    this.nodes = [];

    const chars = str.split("");

    chars.forEach((ch) => {
      let node;
      if (/\d/.test(ch)) {
        node = this.createDigit(ch);
      } else {
        node = this.createStatic(ch);
      }
      this.el.appendChild(node);
      this.nodes.push(node);
    });
  }

  ensureSameStructure(newValue) {
    if (!this.value) return false;
    const oldChars = this.value.split("");
    const newChars = newValue.split("");
    if (oldChars.length !== newChars.length) return false;

    for (let i = 0; i < oldChars.length; i++) {
      const a = /\d/.test(oldChars[i]);
      const b = /\d/.test(newChars[i]);
      if (a !== b) return false;
    }
    return true;
  }

  retargetDigit(state, newDigit) {
    // 先把位置拉回安全区，避免数值大了以后轨道跑飞
    if (state.pos > 70 || state.target > 75) {
      this.normalizeDigitState(state);
    }

    const currentCycle = Math.floor(state.pos / 10);
    let candidate = currentCycle * 10 + newDigit;

    while (candidate <= state.pos + 0.2) {
      candidate += 10;
    }

    // 至少滚一点，但不要无限加太多圈
    if (candidate - state.pos < 0.8) {
      candidate += 10;
    }

    state.target = candidate;
    state.digit = newDigit;
  }

  setValue(newValue, animate = true) {
    newValue = String(newValue);
    if (newValue === this.value) return;

    if (!this.ensureSameStructure(newValue)) {
      this.value = newValue;
      this.buildFromString(newValue);
      return;
    }

    const newChars = newValue.split("");

    newChars.forEach((ch, i) => {
      const node = this.nodes[i];
      if (node.dataset.type === "digit") {
        const state = node._state;
        const newDigit = Number(ch);
        if (animate) {
          this.retargetDigit(state, newDigit);
        } else {
          const cycle = Math.floor(state.pos / 10);
          state.pos = cycle * 10 + newDigit;
          state.target = state.pos;
          state.speed = 0;
          state.digit = newDigit;
          this.applyDigitPosition(state);
        }
      } else {
        node.textContent = ch;
      }
    });

    this.value = newValue;
    if (animate) this.startLoop();
  }

  startLoop() {
    if (this.running) return;
    this.running = true;
    this.lastTs = performance.now();
    this.rafId = requestAnimationFrame(this.tick.bind(this));
  }

  stopLoop() {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
  }

  createDigit(char) {
    const wrapper = document.createElement("span");
    wrapper.className = "kpi_digit";
    wrapper.dataset.type = "digit";

    const track = document.createElement("span");
    track.className = "kpi_track";

    const repeats = 10; // 原来是 6
    const sequence = [];
    for (let r = 0; r < repeats; r++) {
      for (let i = 0; i < 10; i++) {
        sequence.push(i);
      }
    }

    sequence.forEach(n => {
      const item = document.createElement("span");
      item.textContent = n;
      track.appendChild(item);
    });

    wrapper.appendChild(track);

    const digit = Number(char);
    const startIndex = 40 + digit; // 也放更中间一点
    const state = {
      type: "digit",
      el: wrapper,
      track,
      pos: startIndex,
      target: startIndex,
      digit,
      speed: 0
    };

    wrapper._state = state;
    this.applyDigitPosition(state);

    return wrapper;
  }

  normalizeDigitState(state) {
    const SAFE_BASE = 40;
    const currentDigit = ((Math.round(state.pos) % 10) + 10) % 10;
    const targetDigit = ((Math.round(state.target) % 10) + 10) % 10;
    const frac = state.pos - Math.floor(state.pos);

    state.pos = SAFE_BASE + currentDigit + frac;
    state.target = SAFE_BASE + targetDigit;

    this.applyDigitPosition(state);
  }

  tick(ts) {
    const dt = Math.min((ts - this.lastTs) / 1000, 0.05);
    this.lastTs = ts;

    let anyMoving = false;

    for (const node of this.nodes) {
      if (node.dataset.type !== "digit") continue;
      const s = node._state;

      const dist = s.target - s.pos;

      if (Math.abs(dist) < 0.02) {
        s.pos = s.target;
        s.speed = 0;
        this.applyDigitPosition(s);
        continue;
      }

      anyMoving = true;

      const accel = Math.max(45, Math.min(120, Math.abs(dist) * 18));
      s.speed += accel * dt;

      const brakingDist = Math.max(0.6, s.speed * 0.18);
      if (dist < brakingDist) {
        s.speed *= Math.pow(0.08, dt);
      }

      const step = Math.min(dist, s.speed * dt);
      s.pos += step;

      if (s.pos > s.target) s.pos = s.target;

      if (s.pos > 75) {
        this.normalizeDigitState(s);
      }

      this.applyDigitPosition(s);
    }

    if (anyMoving) {
      this.rafId = requestAnimationFrame(this.tick.bind(this));
    } else {
      this.stopLoop();
    }
  }
}

function formatUSD(value) {
  return "USD " + Math.round(value).toLocaleString("en-US");
}

let dashboardSnapshot = null;
let lastZoom = null;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const dashboardItems = new Map();
const dashboardAskButtons = [];

function addDashboardHeader(container, title, label, shortLabel) {
  const header = document.createElement('div');
  header.className = 'dashboard-card-header';
  const fullText = document.createElement('span');
  fullText.className = 'dashboard-title-full';
  fullText.textContent = label;
  const shortText = document.createElement('span');
  shortText.className = 'dashboard-title-short';
  shortText.textContent = shortLabel;
  title.replaceChildren(fullText, shortText);
  title.title = label;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'dashboard-ask';
  button.textContent = 'Ask';
  button.setAttribute('aria-label', `Ask AI about ${label}`);
  button.disabled = true;
  button.addEventListener('click', () => attachDashboardItem(getDashboardItem(container)));
  dashboardAskButtons.push(button);
  header.append(title, button);
  container.prepend(header);
  return button;
}

const kpiDefinitions = [
  { key: 'totalPropertyValue', shortLabel: 'Total value' },
  { key: 'averagePropertyPrice', shortLabel: 'Avg. price' },
  { key: 'totalRentalRevenue', shortLabel: 'Rental revenue' },
  { key: 'maintenanceCost', shortLabel: 'Maintenance' }
];

const kpiMetrics = kpiCards.map((card, index) => {
  const { key, shortLabel } = kpiDefinitions[index];
  const title = card.querySelector('.kpi_title');
  const label = title.textContent.trim();
  const inner = card.querySelector('.kpi_inner');
  inner.setAttribute('aria-hidden', 'true');
  const value = document.createElement('span');
  value.className = 'dashboard-value';
  value.id = `dashboard-${key}-value`;
  value.textContent = 'Waiting for map data';
  card.setAttribute('role', 'group');
  card.setAttribute('aria-label', label);
  card.append(value);

  const button = addDashboardHeader(card, title, label, shortLabel);
  button.classList.add('dashboard-kpi-ask');
  button.setAttribute('aria-describedby', value.id);
  dashboardItems.set(card, () => ({
    kind: 'kpi',
    key,
    title: label,
    value: formatUSD(dashboardSnapshot.kpi[key]),
    simulated: true
  }));

  return {
    key,
    value,
    rolling: new RollingKPI(card.querySelector('.kpi_number')),
    unit: card.querySelector('.kpi_unit'),
    fullValue: card.querySelector('.kpi_back span')
  };
});

const chartInstances = [lineChart, barChart, donutChart];
chartMetrics.forEach((metric, index) => {
  const { key, label, shortLabel, unit, canvas, box } = metric;
  const title = document.createElement('span');
  title.className = 'dashboard-chart-title';
  addDashboardHeader(box, title, label, shortLabel);
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `${label}. Waiting for map data.`);
  const chart = chartInstances[index];
  dashboardItems.set(box, () => ({
    kind: 'chart',
    key,
    label,
    labels: [...chart.data.labels],
    values: [...chart.data.datasets[0].data],
    unit,
    simulated: true
  }));
});

function getDashboardItem(container) {
  if (!dashboardSnapshot) return null;
  return dashboardItems.get(container)?.();
}

window.updateDashboardFromZoom = (zoom, force = false) => {
  if (!Number.isFinite(zoom) || (!force && (!dashboardSnapshot || lastZoom === zoom))) return;
  const firstSnapshot = !dashboardSnapshot;
  lastZoom = zoom;
  dashboardSnapshot = buildDashboardDataFromZoom(zoom);

  for (const metric of kpiMetrics) {
    const value = dashboardSnapshot.kpi[metric.key];
    const parts = formatCompactParts(value);
    metric.rolling.setValue(parts.numberText, !reducedMotion.matches);
    metric.unit.textContent = parts.unitText;
    const fullValue = formatUSD(value);
    metric.fullValue.textContent = fullValue;
    metric.value.textContent = fullValue;
  }

  lineChart.data.datasets[0].data = dashboardSnapshot.lineData;
  barChart.data.datasets[0].data = dashboardSnapshot.barData;
  donutChart.data.datasets[0].data = dashboardSnapshot.donutData;
  dashboardSnapshot.donutData.forEach((value, index) => {
    distributionLegendValues[index].textContent = formatShare(value);
  });

  if (firstSnapshot) {
    document.body.classList.add('dashboard-ready');
    for (const button of dashboardAskButtons) button.disabled = false;
  }
  for (const metric of chartMetrics) {
    const { labels, values } = getDashboardItem(metric.box);
    const points = labels.map((label, index) => `${label}: ${values[index]}`);
    metric.canvas.setAttribute('aria-label', `${metric.label}. Simulated values in ${metric.unit}. ${points.join(', ')}.`);
  }
  for (const chart of chartInstances) chart.update('none');
};

function showDashboardAfterFirstBuilding(event) {
  const eventZoom = Number(event?.detail?.zoom);

  const initialZoom = Number.isFinite(eventZoom)
    ? eventZoom
    : Number.isFinite(Number(window.__firstBuildingRenderZoom))
      ? Number(window.__firstBuildingRenderZoom)
      : 1400;

  // true：强制从初始 0 数据切换到正常数据
  window.updateDashboardFromZoom(initialZoom, true);

}

window.addEventListener(
  "map:first-building-rendered",
  showDashboardAfterFirstBuilding,
  { once: true }
);

// 防止 map 比 dashboard 更早触发事件
if (window.__firstBuildingRendered) {
  showDashboardAfterFirstBuilding({
    detail: {
      zoom: window.__firstBuildingRenderZoom,
    },
  });
}

// interaction

let fakeLiftInited = false;

function initFakeLiftGhost() {
  if (fakeLiftInited) return;
  fakeLiftInited = true;

  let ghost = null;
  let currentSource = null;
  let disabledIframes = [];
  let dragController = null;
  let dropRafId = 0;

  let offsetX = 0;
  let offsetY = 0;

  const ghostState = {
    x: 0,
    y: 0,
    rotX: 0,
    rotY: 0,
    scale: 1.02,
    opacity: 1,
    shadowX: 50,
    shadowY: 100,
    shadowBlur: 10,
    shadowAlpha: 0.3,
    highlightAlpha: 0.7,
    innerAlpha: 0.2
  };

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  function disableIframesDuringDrag() {
    disabledIframes = [...document.querySelectorAll('iframe')];
    disabledIframes.forEach((frame) => {
      frame.dataset.prevPointerEvents = frame.style.pointerEvents || '';
      frame.style.pointerEvents = 'none';
    });
  }

  function restoreIframesAfterDrag() {
    disabledIframes.forEach((frame) => {
      frame.style.pointerEvents = frame.dataset.prevPointerEvents || '';
      delete frame.dataset.prevPointerEvents;
    });
    disabledIframes = [];
  }

  function copyCanvasBitmap(fromEl, toEl) {
    const srcCanvases = fromEl.querySelectorAll('canvas');
    const dstCanvases = toEl.querySelectorAll('canvas');

    srcCanvases.forEach((src, i) => {
      const dst = dstCanvases[i];
      if (!dst) return;

      dst.width = src.width;
      dst.height = src.height;
      dst.style.width = getComputedStyle(src).width;
      dst.style.height = getComputedStyle(src).height;

      const ctx = dst.getContext('2d');
      if (ctx) ctx.drawImage(src, 0, 0);
    });
  }

  function applyGhostState() {
    if (!ghost) return;

    ghost.style.setProperty('--ghost-x', `${ghostState.x}px`);
    ghost.style.setProperty('--ghost-y', `${ghostState.y}px`);
    ghost.style.setProperty('--ghost-scale', `${ghostState.scale}`);
    ghost.style.setProperty('--ghost-rot-x', `${ghostState.rotX}deg`);
    ghost.style.setProperty('--ghost-rot-y', `${ghostState.rotY}deg`);
    ghost.style.setProperty('--ghost-opacity', `${ghostState.opacity}`);

    ghost.style.setProperty('--shadow-x', `${ghostState.shadowX}px`);
    ghost.style.setProperty('--shadow-y', `${ghostState.shadowY}px`);
    ghost.style.setProperty('--shadow-blur', `${ghostState.shadowBlur}px`);
    ghost.style.setProperty('--shadow-alpha', `${ghostState.shadowAlpha}`);

    ghost.style.setProperty('--highlight-alpha', `${ghostState.highlightAlpha}`);
    ghost.style.setProperty('--inner-alpha', `${ghostState.innerAlpha}`);
  }

  function createGhost(el) {
    const rect = el.getBoundingClientRect();
    const clone = el.cloneNode(true);
    clone.inert = true;
    for (const element of clone.querySelectorAll('[id]')) element.removeAttribute('id');

    clone.classList.add('drag-ghost', 'is-dragging');
    clone.style.width = `${rect.width}px`;
    clone.style.height = `${rect.height}px`;

    document.body.appendChild(clone);
    copyCanvasBitmap(el, clone);

    return clone;
  }

  function moveGhost(clientX, clientY) {
    if (!ghost) return;

    ghostState.x = clientX - offsetX;
    ghostState.y = clientY - offsetY;
    ghostState.rotY = clamp((clientX - window.innerWidth / 2) * 0.01, -6, 6);
    ghostState.rotX = clamp(-(clientY - window.innerHeight / 2) * 0.01, -6, 6);

    ghostState.scale = 1.02;
    ghostState.opacity = 1;

    ghostState.shadowX = 50;
    ghostState.shadowY = 100;
    ghostState.shadowBlur = 10;
    ghostState.shadowAlpha = 0.3;
    ghostState.highlightAlpha = 0.7;
    ghostState.innerAlpha = 0.2;

    applyGhostState();
  }

  function stopDragListeners() {
    dragController?.abort();
    dragController = null;
  }

  function cleanupNow() {
    stopDragListeners();

    if (dropRafId) {
      cancelAnimationFrame(dropRafId);
      dropRafId = 0;
    }

    if (ghost) {
      ghost.remove();
      ghost = null;
    }

    if (currentSource) {
      currentSource.classList.remove('fake-lift-source');
      currentSource = null;
    }

    restoreIframesAfterDrag();
  }

  function playDropAnimationAndCleanup(clientX, clientY) {
    if (!ghost) {
      cleanupNow();
      return;
    }
    if (reducedMotion.matches) {
      triggerDropIntoChatFrame(currentSource, clientX, clientY);
      cleanupNow();
      return;
    }

    ghost.classList.remove('is-dragging');
    ghost.classList.add('is-dropping');

    const startY = ghostState.y;
    const startScale = ghostState.scale;
    const startShadowX = ghostState.shadowX;
    const startShadowY = ghostState.shadowY;
    const startShadowBlur = ghostState.shadowBlur;
    const startShadowAlpha = ghostState.shadowAlpha;
    const startHighlightAlpha = ghostState.highlightAlpha;
    const startInnerAlpha = ghostState.innerAlpha;

    // 这里不是现实单位 9.8 m/s²，而是映射到屏幕的 px/s²
    // 这组数值对 60~80px 掉落看起来比较像“重力”
    const gravity = 1800;     // px / s²
    const maxDrop = 72;       // px
    const durationSec = Math.sqrt((2 * maxDrop) / gravity);
    const startTime = performance.now();

    const step = (now) => {
      const elapsedSec = Math.min((now - startTime) / 1000, durationSec);
      const progress = elapsedSec / durationSec;

      // 自由落体：s = 1/2 g t²
      const dropY = Math.min(0.5 * gravity * elapsedSec * elapsedSec, maxDrop);

      // 阴影靠拢速度可以略快于物体本身
      const shadowT = 1 - Math.pow(1 - progress, 2.2);

      // 后半段快速淡出
      const fadeT = progress < 0.62 ? 0 : (progress - 0.62) / 0.38;

      ghostState.y = startY + dropY;
      ghostState.scale = lerp(startScale, 0.35, progress);
      ghostState.opacity = lerp(1, 0, fadeT);

      ghostState.shadowX = lerp(startShadowX, 0, shadowT);
      ghostState.shadowY = lerp(startShadowY, 30, shadowT);
      ghostState.shadowBlur = lerp(startShadowBlur, 0, shadowT);
      ghostState.shadowAlpha = lerp(startShadowAlpha, 0, shadowT);

      ghostState.highlightAlpha = lerp(startHighlightAlpha, 0.25, progress);
      ghostState.innerAlpha = lerp(startInnerAlpha, 0.05, progress);

      applyGhostState();

      if (progress < 1) {
        dropRafId = requestAnimationFrame(step);
      } else {
        dropRafId = 0;
        triggerDropIntoChatFrame(currentSource, clientX, clientY, ghost.getBoundingClientRect());
        cleanupNow();
      }
    };

    dropRafId = requestAnimationFrame(step);
  }

  document.addEventListener('pointerdown', (e) => {
    if (!dashboardSnapshot || !panelLeftBottom.classList.contains('layout_2')) return;
    if (e.button !== 0 || e.pointerType === 'touch' || ghost || e.target.closest('button')) return;

    const el = e.target.closest('.kpi_card, .chart_box');
    if (!el || !panelLeftBottom.contains(el)) return;

    const rect = el.getBoundingClientRect();

    currentSource = el;
    currentSource.classList.add('fake-lift-source');

    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;

    ghost = createGhost(el);

    disableIframesDuringDrag();
    moveGhost(e.clientX, e.clientY);

    dragController = new AbortController();
    const { signal } = dragController;

    window.addEventListener(
      'pointermove',
      (evt) => {
        if (!ghost) return;
        moveGhost(evt.clientX, evt.clientY);
      },
      { signal }
    );

    window.addEventListener(
      'pointerup',
      (evt) => {
        stopDragListeners();
        moveGhost(evt.clientX, evt.clientY);
        playDropAnimationAndCleanup(evt.clientX, evt.clientY);
      },
      { signal, once: true }
    );

    window.addEventListener(
      'pointercancel',
      cleanupNow,
      { signal, once: true }
    );
  });
}

initFakeLiftGhost();

function triggerDropIntoChatFrame(sourceEl, clientX, clientY, ghostRect) {
  if (!window_chat.classList.contains('open')) return;
  const rect = chatFrame.getBoundingClientRect();
  if (
    clientX < rect.left || clientX > rect.right ||
    clientY < rect.top || clientY > rect.bottom
  ) {
    return;
  }

  if (ghostRect && !reducedMotion.matches) {
    const impactX = ghostRect.left + ghostRect.width / 2;
    const impactY = ghostRect.bottom;
    chatFrame.contentWindow?.spawnSplashAt?.({
      x: clamp(impactX - rect.left, 0, rect.width),
      y: clamp(impactY - rect.top, 0, rect.height),
      size: 640
    });
  }
  attachDashboardItem(getDashboardItem(sourceEl));
}
