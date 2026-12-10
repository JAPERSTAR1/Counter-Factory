"use strict";

const byId = (id) => document.getElementById(id);
const threadInput = byId("threads");
const operationsInput = byId("operations");
const speedInput = byId("speed");
const mutexInput = byId("mutex");
const cpuInputs = [...document.querySelectorAll('[name="cpu-mode"]')];
const setupInputs = [threadInput, operationsInput, mutexInput, ...cpuInputs];
const speeds = [.25, .5, .75, 1, 1.5, 2, 4];
const tickDuration = 760;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const stackedLayout = matchMedia("(max-width: 46rem)");
const colors = ["#3EE6C4", "#c5afff", "#FF5FD2", "#99d7ff", "#ffabbb", "#d2e899", "#d5dbff", "#ffcc9e"];
const phases = ["READ", "INCREMENT", "WRITE"];
const phaseColors = { READ: "#a7d9ff", INCREMENT: "#c8baff", WRITE: "#3EE6C4" };
const symbols = { READ: "R", INCREMENT: "+1", WRITE: "W" };
const twoDigits = (number) => String(number).padStart(2, "0");
const workerName = (thread) => `T${thread.id}`;

function readSettings() {
  return {
    threadCount: Number(threadInput.value),
    operations: Number(operationsInput.value),
    cores: Number(cpuInputs.find((input) => input.checked).value),
    useMutex: mutexInput.checked
  };
}

// The state below is the simulation. The factory drawing and event bubbles
// show its results. They never choose, randomize, or correct the counter.
function createSimulation(config) {
  return {
    config, counter: 0, tick: 0, totalWrites: 0, cursor: 0,
    expected: config.threadCount * config.operations,
    mutexOwner: null,
    threads: Array.from({ length: config.threadCount }, (_, index) => ({
      id: index + 1, phase: "READ", readValue: null, local: null, completed: 0
    }))
  };
}

function chooseThreads(state) {
  const { config, threads } = state;
  const assignments = Array(config.cores).fill(null);
  if (state.mutexOwner) {
    // The owner keeps the gate across all three steps of its operation.
    assignments[(state.mutexOwner.id - 1) % config.cores] = state.mutexOwner;
    return assignments;
  }

  // Round-robin schedules each runnable worker for one phase at a time.
  // With the gate off, other workers can READ before the first one WRITEs.
  const limit = config.useMutex ? 1 : config.cores;
  let assigned = 0;
  for (let scanned = 0; scanned < threads.length && assigned < limit; scanned += 1) {
    const thread = threads[state.cursor];
    state.cursor = (state.cursor + 1) % threads.length;
    if (thread.completed === config.operations) continue;
    const lane = config.useMutex ? (thread.id - 1) % config.cores : assigned;
    assignments[lane] = thread;
    assigned += 1;
  }
  return assignments;
}

function advanceSimulation(state, assignments = chooseThreads(state)) {
  const counterAtStart = state.counter;
  state.tick += 1;

  // A multi-core tick shares a starting snapshot for reads. Writes commit
  // in lane order so the visual trace is reproducible, including ties.
  return assignments.flatMap((thread, lane) => {
    if (!thread) return [];
    const action = thread.phase;
    const event = { thread, lane, action, tick: state.tick, stale: false, before: null, after: null, detail: "" };
    if (action === "READ") {
      if (state.config.useMutex) state.mutexOwner = thread;
      thread.readValue = counterAtStart;
      thread.local = counterAtStart;
      thread.phase = "INCREMENT";
      event.detail = `Copied ${thread.local} from the register${state.config.useMutex ? " after acquiring the mutex" : ""}.`;
    } else if (action === "INCREMENT") {
      const before = thread.local;
      thread.local += 1;
      thread.phase = "WRITE";
      event.detail = `Private copy ${before} → ${thread.local}.`;
    } else {
      event.before = state.counter;
      event.after = thread.local;
      event.stale = thread.readValue !== state.counter;
      state.counter = thread.local;
      state.totalWrites += 1;
      thread.completed += 1;
      thread.phase = "READ";
      event.detail = `Register ${event.before} → ${event.after}.`;
      if (event.stale) event.detail += ` Stale read of ${thread.readValue} caused a lost update.`;
      if (state.config.useMutex) {
        state.mutexOwner = null;
        event.detail += " Mutex released.";
      }
    }
    return [event];
  });
}

function element(tag, className, value = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = value;
  return node;
}

// The event conveyor creates one column per simulated tick, with one
// inspectable bubble for each CPU that performed a step in that tick.
function describeEvent(event) {
  return `Tick ${event.tick} · CPU ${event.lane + 1} · ${workerName(event.thread)} · ${event.action} · ${event.detail}`;
}

let selectedBubble = null;
const tape = byId("tape");
const tapeInner = byId("tape-inner");

function showTrace(event) {
  const trace = byId("trace");
  trace.textContent = describeEvent(event);
  trace.classList.toggle("danger", event.stale);
}

function appendEvents(events) {
  const followLatest = tape.scrollWidth - tape.clientWidth - tape.scrollLeft < 10;
  if (!tapeInner.classList.contains("has-events")) {
    const labels = element("div", "tape-labels");
    for (let lane = 1; lane <= simulation.config.cores; lane += 1) {
      labels.append(element("span", "", `CPU ${lane}`));
    }
    tapeInner.replaceChildren(labels);
    tapeInner.classList.add("has-events");
  }
  const group = element("div", "tick-group");
  const timestamp = element("time", "tick-time", `t${twoDigits(events[0].tick)}`);
  timestamp.setAttribute("aria-hidden", "true");
  const bubbles = element("div", "tick-bubbles");
  for (const event of events) {
    const bubble = element("button", `tape-event ${event.action.toLowerCase()}${event.stale ? " collision" : ""}`);
    bubble.type = "button";
    bubble.title = describeEvent(event);
    bubble.setAttribute("aria-label", bubble.title);
    bubble.setAttribute("aria-pressed", "false");
    bubble.style.setProperty("--worker-color", colors[event.thread.id - 1]);
    bubble.style.gridRow = event.lane + 1;
    bubble.append(element("span", "glyph", event.stale ? "!" : symbols[event.action]), element("span", "thread-token", workerName(event.thread)));
    bubble.addEventListener("click", () => {
      if (selectedBubble) selectedBubble.setAttribute("aria-pressed", "false");
      selectedBubble = bubble;
      selectedBubble.setAttribute("aria-pressed", "true");
      showTrace(event);
    });
    bubbles.append(bubble);
  }
  group.append(timestamp, bubbles);
  tapeInner.append(group);
  if (followLatest) tape.scrollLeft = tape.scrollWidth;
  if (!selectedBubble) showTrace(events.find((event) => event.stale) ?? events.at(-1));
}

function clearTape() {
  selectedBubble = null;
  tape.scrollLeft = 0;
  tapeInner.classList.remove("has-events");
  tapeInner.replaceChildren(element("p", "tape-empty", "Start the factory or select Step to add events."));
  byId("trace").className = "trace";
  byId("trace").textContent = "Select an event bubble to inspect its values and CPU track.";
}

// Replacing the digit elements makes both layers animate even if the
// overwritten value and the new value are the same, such as 1 → 1.
const floor = byId("floor");
const register = byId("register");
const glass = byId("register-glass");
const warning = byId("warning");
const impacts = [...floor.querySelectorAll(".impact")];
let warningTimer = null;

function animateClass(node, name) {
  node.classList.remove(name);
  void node.offsetWidth;
  node.classList.add(name);
}

function showWrite(events) {
  const writes = events.filter((event) => event.action === "WRITE");
  if (!writes.length) return;
  const finalWrite = writes.at(-1);
  const collisions = writes.filter((event) => event.stale);
  const collision = collisions[0];
  const previous = collision ?? writes[0];
  const oldDigit = element("span", "digit old", twoDigits(previous.before));
  oldDigit.setAttribute("aria-hidden", "true");
  const digit = element("span", "digit new", twoDigits(finalWrite.after));
  digit.id = "counter";
  glass.replaceChildren(oldDigit, digit);
  register.classList.toggle("danger", Boolean(collision));
  const note = byId("register-note");
  note.textContent = collision
    ? `${workerName(collision.thread)} overwrote ${collision.before} → ${collision.after}`
    : `${workerName(finalWrite.thread)} wrote ${finalWrite.after}`;
  if (collisions.length > 1) {
    const workers = collisions.map((event) => workerName(event.thread)).join(" + ");
    note.textContent = `${workers} · ${collision.before} → ${finalWrite.after}`;
  }

  clearTimeout(warningTimer);
  warning.hidden = !collision;
  if (collision) {
    const geometry = floorGeometry();
    for (const event of collisions) {
      const effect = impacts[event.lane];
      effect.style.left = `${geometry.stations[2]}px`;
      effect.style.top = `${geometry.beltYs[event.lane]}px`;
      animateClass(effect, "burst");
    }
    animateClass(floor, "shake");
    animateClass(register, "flash");
    animateClass(warning, "pop");
    warningTimer = setTimeout(() => { warning.hidden = true; }, 1350);
  }
}

function updateMeters() {
  const { config, expected, totalWrites, counter, tick, mutexOwner } = simulation;
  const lost = totalWrites - counter;
  byId("tick-label").textContent = `Tick ${twoDigits(tick)}`;
  byId("expected").textContent = twoDigits(expected);
  byId("writes").textContent = `${twoDigits(totalWrites)} / ${twoDigits(expected)}`;
  byId("lost").textContent = twoDigits(lost);
  byId("loss-meter").classList.toggle("danger", lost > 0);
  byId("gate").dataset.lock = mutexOwner ? "held" : config.useMutex ? "on" : "off";
  byId("lock-state").textContent = mutexOwner ? `${workerName(mutexOwner)} holds` : config.useMutex ? "Open" : "Off";
}

// FACTORY DRAWING   Coordinates are in CSS pixels. The backing canvas is
// scaled to the display density so the tracks and small labels stay sharp.
const canvas = byId("factory");
const ctx = canvas.getContext("2d");
let boardWidth = 0;
let boardHeight = 0;

function resizeFloor() {
  boardWidth = canvas.clientWidth;
  boardHeight = canvas.clientHeight;
  if (!boardWidth || !boardHeight) return;
  const density = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(boardWidth * density);
  canvas.height = Math.round(boardHeight * density);
  ctx.setTransform(canvas.width / boardWidth, 0, 0, canvas.height / boardHeight, 0, 0);
  drawFloor();
}

function rounded(x, y, width, height, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function line(points, color, width = 1) {
  ctx.beginPath();
  points.forEach(([x, y], index) => {
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.lineWidth = 1;
}

function label(value, x, y, color = "#c3cae5", size = 12, align = "center", weight = 700) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px Cascadia Mono, Consolas, monospace`;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(value, x, y);
}

function dot(x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function floorGeometry() {
  const w = boardWidth;
  const h = boardHeight;
  const small = w < 535;
  return {
    w, h, small,
    railStart: small ? 11 : 24,
    railEnd: w - (small ? 11 : 24),
    stations: [w * (small ? .225 : .255), w * .5, w * (small ? .785 : .745)],
    stationY: h - 231,
    beltYs: simulation.config.cores === 1 ? [h - 141] : [h - 169, h - 111],
    dockY: h - 39
  };
}

function drawBlueprint({ w, h }) {
  const fill = ctx.createRadialGradient(w * .5, h * .35, 12, w * .5, h * .35, Math.max(w * .64, h));
  fill.addColorStop(0, "#292650");
  fill.addColorStop(1, "#0a0e25");
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, w, h);
  const glow = ctx.createRadialGradient(w * .78, h * .78, 0, w * .78, h * .78, w * .49);
  glow.addColorStop(0, "#3ee6c41c");
  glow.addColorStop(1, "#3ee6c400");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  for (let x = w % 24 / 2; x < w; x += 24) line([[x, 0], [x, h]], "#ada8f522");
  for (let y = 12; y < h; y += 24) line([[0, y], [w, y]], "#ada8f522");
  for (let x = 36; x < w - 10; x += 96) {
    for (let y = 20; y < h; y += 72) {
      line([[x - 3, y], [x + 3, y]], "#b7a3ff36");
      line([[x, y - 3], [x, y + 3]], "#b7a3ff36");
    }
  }
}

function drawWiring(g) {
  // Only Read and Write connect to the register. Increment is private.
  const center = g.w / 2;
  const junction = g.stationY - 24;
  for (const index of [0, 2]) {
    const x = g.stations[index];
    const phase = phases[index];
    const power = displayPlan.some((stop) => stop?.phase === phase);
    const color = phaseColors[phase];
    const points = [[center, junction - 28], [center, junction], [x, junction], [x, g.stationY - 8]];
    line(points, "#0a1024", 7);
    line(points, `${color}${power ? "c8" : "65"}`, 2);
    dot(x, junction, 3, power ? color : "#9187bb");
  }
}

function drawGate(g) {
  // The gate sits ahead of the Read station and remains held through Write.
  if (simulation.config.useMutex) {
    const held = Boolean(simulation.mutexOwner);
    const x = g.railStart + (g.small ? 7 : 78);
    const top = g.beltYs[0] - 24;
    const end = g.beltYs.at(-1) + 23;
    rounded(x - 4, top, 8, end - top, 2, "#393458", "#8176a5");
    for (const y of g.beltYs) {
      rounded(x - 8, y - 20, 16, 6, 2, "#51427d", "#b29bff");
      rounded(x - 8, y + 14, 16, 6, 2, "#51427d", "#b29bff");
    }
    dot(x, top - 5, 3, held ? "#c5afff" : "#3EE6C4");
  }
}

function drawStation(g, phase, index) {
  const x = g.stations[index];
  const y = g.stationY;
  const color = phaseColors[phase];
  const active = displayPlan.some((stop) => stop?.phase === phase);
  const stationWidth = g.small ? 80 : 111;
  const lastBelt = g.beltYs.at(-1);
  const shading = ctx.createLinearGradient(0, y - 17, 0, y + 17);
  shading.addColorStop(0, "#3b3b61");
  shading.addColorStop(1, "#1a1e3b");

  for (const edge of [-1, 1]) {
    const beamX = x + edge * (g.small ? 29 : 37);
    line([[beamX, y + 14], [beamX, lastBelt + 20]], "#0b1125", 5);
    line([[beamX, y + 14], [beamX, lastBelt + 20]], `${color}4e`, 2);
  }
  rounded(x - stationWidth / 2, y - 13, stationWidth, 31, 6, "#0b0e22");
  rounded(x - stationWidth / 2, y - 17, stationWidth, 30, 5, shading, `${color}${active ? "e0" : "85"}`);
  rounded(x - stationWidth / 2 + 5, y + 17, stationWidth - 10, 3, 1, `${color}${active ? "be" : "40"}`);
  dot(x - stationWidth / 2 + 6, y - 11, 1.5, color);
  dot(x + stationWidth / 2 - 6, y - 11, 1.5, color);
  label(phase, x, y - 1, color, g.small ? 10.5 : 13);
}

function drawBelt(g, y, index, offset) {
  const left = g.railStart;
  const right = g.railEnd;
  const width = right - left;
  rounded(left, y - 21, width, 45, 9, "#090e24", "#6d6495");
  rounded(left + 3, y - 17, width - 6, 33, 7, "#161b38", "#39345a");

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left + 5, y - 15, width - 10, 30, 5);
  ctx.clip();
  for (let x = left - 30 + offset % 20; x < right + 10; x += 20) {
    ctx.fillStyle = "#222548";
    ctx.fillRect(x, y - 15, 14, 30);
    line([[x + 1, y - 13], [x + 1, y + 13]], "#38365f");
  }
  line([[left, y - 12], [right, y - 12]], "#9185c14f");
  line([[left, y + 11], [right, y + 11]], "#9185c14f");
  ctx.restore();

  line([[left + 10, y - 20], [right - 10, y - 20]], "#ae9fe7a0");
  line([[left + 10, y + 22], [right - 10, y + 22]], "#8b7dc695");
  for (const end of [left + 6, right - 6]) {
    dot(end, y - 16, 2, "#c1b4f2");
    dot(end, y + 16, 2, "#c1b4f2");
  }
  for (const [station, x] of g.stations.entries()) {
    const color = phaseColors[phases[station]];
    rounded(x - 23, y - 20, 46, 41, 5, `${color}14`, `${color}76`);
    line([[x - 19, y + 20], [x + 19, y + 20]], `${color}d4`, 2);
  }
  rounded(left + 5, y - 10, g.small ? 47 : 60, 20, 3, "#101631", "#71669e");
  label(`CPU ${index + 1}`, left + (g.small ? 28 : 35), y, "#e8ecf8", g.small ? 10 : 11);
  if (!g.small) {
    for (let x = right - 39; x <= right - 20; x += 9) {
      line([[x - 4, y - 5], [x, y], [x - 4, y + 5]], "#b8acdf83", 1.5);
    }
  }
}

function dockPosition(g, threadId) {
  const count = simulation.config.threadCount;
  const firstX = g.small ? 39 : Math.max(154, g.w * .19);
  const increment = Math.min(g.small ? 42 : 66, (g.w - firstX - 34) / Math.max(count - 1, 1));
  return { x: firstX + increment * (threadId - 1), y: g.dockY, scale: g.small ? .77 : .94 };
}

function drawDock(g) {
  const left = g.railStart;
  const right = g.railEnd;
  const y = g.dockY;
  const linkX = g.small ? 20 : 48;
  ctx.setLineDash([3, 5]);
  line([[linkX, g.beltYs.at(-1) + 24], [linkX, y - 23]], "#b2a0fbbb", 2);
  ctx.setLineDash([]);
  rounded(left, y - 22, right - left, 44, 7, "#191d3d", "#534d7a");
  line([[left + 7, y + 19], [right - 7, y + 19]], "#716796");
  const waiting = simulation.config.threadCount - displayPlan.filter(Boolean).length;
  if (g.small) {
    label(`DISPATCH QUEUE  /  ${waiting}`, left + 3, y - 31, "#c5b4f7", 10, "left");
  } else {
    label("DISPATCH QUEUE", left + 12, y - 7, "#d0c3ff", 11, "left");
    label(`${waiting} in dock`, left + 12, y + 9, "#b2b8d8", 10, "left", 500);
  }
  for (const thread of simulation.threads) {
    const { x } = dockPosition(g, thread.id);
    rounded(x - (g.small ? 15 : 24), y - 18, g.small ? 30 : 48, 36, 4, "#111631", "#494373");
    if (displayPlan[thread.id - 1]) label(workerName(thread), x, y, "#a3acce", 10);
  }
}

function drawRobot(thread, point, active, showDockValue) {
  const { x, y, scale } = point;
  const color = colors[thread.id - 1];
  const done = thread.completed === simulation.config.operations;
  const waiting = simulation.mutexOwner && simulation.mutexOwner !== thread && !done;
  const showValue = thread.local !== null && (active || (showDockValue && thread.phase !== "READ"));
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.globalAlpha = done && !active ? .66 : 1;
  ctx.beginPath();
  ctx.ellipse(0, 13, 24, 6, 0, 0, Math.PI * 2);
  ctx.fillStyle = "#050714ae";
  ctx.fill();

  // Two treads, chassis, faceplate, and antenna make up each worker.
  for (const edge of [-1, 1]) {
    const side = edge * 15;
    rounded(side - 6.5, -6, 13, 20, 5, "#101225", "#8c83bd");
    line([[side - 3, 0], [side + 3, 0]], "#9a91c8");
    line([[side - 3, 6], [side + 3, 6]], "#9a91c8");
  }
  const body = ctx.createLinearGradient(0, -18, 0, 15);
  body.addColorStop(0, color);
  body.addColorStop(.66, `${color}cc`);
  body.addColorStop(1, "#555881");
  rounded(-16, -16, 32, 29, 7, body, color);
  rounded(-12, -9, 24, 12, 4, "#0b1327", "#25294c");
  line([[-4, -16], [0, -22], [5, -22]], color, 1.5);
  dot(6, -22, 2.5, waiting ? "#c6b4ff" : color);
  rounded(-7, -6, 4, waiting ? 2 : 5, 1, waiting ? "#d7cbff" : "#e2f9fd");
  rounded(3, -6, 4, waiting ? 2 : 5, 1, waiting ? "#d7cbff" : "#e2f9fd");
  label(workerName(thread), 0, 8, "#060918", 9.2);
  if (showValue) {
    const text = String(thread.local);
    const bubbleWidth = text.length > 1 ? 22 : 17;
    rounded(13, -24, bubbleWidth, 15, 6, "#11132a", color);
    label(text, 13 + bubbleWidth / 2, -16, color, 10);
  } else if (done) {
    dot(16, -13, 4, "#3EE6C4");
  }
  ctx.restore();
}

function stopPosition(g, thread, stop) {
  if (!stop) return dockPosition(g, thread.id);
  return { x: g.stations[phases.indexOf(stop.phase)], y: g.beltYs[stop.lane], scale: g.small ? .91 : 1.16 };
}

function smooth(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function between(start, end, t) {
  return {
    x: start.x + (end.x - start.x) * t,
    y: start.y + (end.y - start.y) * t,
    scale: start.scale + (end.scale - start.scale) * t
  };
}

function robotPosition(g, thread, previous, next, progress) {
  const start = stopPosition(g, thread, previous);
  const end = stopPosition(g, thread, next);
  if (reducedMotion.matches || progress >= 1) return end;
  if (previous && next) return between(start, end, smooth(progress));
  if (!previous && !next) return start;

  // Leaving workers clear the track first. New workers enter from the
  // dispatch side before riding to their scheduled station.
  if (previous) {
    const exit = { x: g.railStart + 34, y: start.y, scale: start.scale };
    return progress < .19
      ? between(start, exit, smooth(progress / .19))
      : between(exit, end, smooth((progress - .19) / .19));
  }
  const entry = { x: g.railStart + (g.small ? 41 : 66), y: end.y, scale: end.scale };
  return progress < .57
    ? between(start, entry, smooth((progress - .36) / .21))
    : between(entry, end, smooth((progress - .57) / .43));
}

function drawFloor() {
  if (!simulation || !boardWidth || !boardHeight) return;
  const g = floorGeometry();
  const progress = movement ? movement.elapsed / tickDuration : 1;
  const target = movement ? movement.stops : displayPlan;
  const beltOffset = reducedMotion.matches ? 0 : (simulation.tick + progress) * 44;
  drawBlueprint(g);
  drawWiring(g);
  g.beltYs.forEach((y, index) => drawBelt(g, y, index, beltOffset));
  drawGate(g);
  phases.forEach((phase, index) => drawStation(g, phase, index));
  drawDock(g);

  const placements = simulation.threads.map((thread) => {
    const index = thread.id - 1;
    const next = target[index];
    const position = robotPosition(g, thread, displayPlan[index], next, progress);
    return { thread, position, active: position.y < g.dockY - 18 };
  });
  placements.sort((first, second) => first.position.y - second.position.y);
  placements.forEach(({ thread, position, active }) => drawRobot(thread, position, active, !g.small));
}

// AUDIO   Short synthesized notes work offline. We unlock the output from
// a user gesture and play cues only when a simulation tick commits.
const soundInput = byId("sound-effects");
const BrowserAudioContext = window.AudioContext ?? window.webkitAudioContext;
const soundCues = {
  READ: { type: "sine", notes: [{ hz: 560, at: 0, length: .08 }] },
  INCREMENT: { type: "sine", notes: [{ hz: 660, at: 0, length: .07 }, { hz: 880, at: .045, length: .08 }] },
  WRITE: { type: "triangle", notes: [{ hz: 350, at: 0, length: .105 }] },
  lost: { type: "triangle", notes: [{ hz: 280, at: 0, length: .11 }, { hz: 185, at: .08, length: .14 }] },
  incorrect: { type: "square", notes: [{ hz: 165, at: 0, length: .14 }, { hz: 110, at: .19, length: .24 }] },
  correct: { type: "sine", notes: [
    { hz: 523, at: 0, length: .16 }, { hz: 659, at: .09, length: .17 },
    { hz: 784, at: .18, length: .18 }, { hz: 1047, at: .28, length: .32 }
  ] }
};
let soundContext = null;
let soundOutput = null;
let pendingSound = null;
const activeTones = new Set();

if (!BrowserAudioContext) {
  soundInput.checked = false;
  soundInput.disabled = true;
  soundInput.title = "Sound effects are unavailable in this browser.";
}

function prepareSound() {
  if (!soundInput.checked || !BrowserAudioContext) return;
  try {
    if (!soundContext) {
      soundContext = new BrowserAudioContext();
      soundOutput = soundContext.createGain();
      soundOutput.gain.value = .085;
      soundOutput.connect(soundContext.destination);
    }
    if (soundContext.state !== "running") {
      soundContext.resume().then(() => {
        const cues = pendingSound;
        pendingSound = null;
        if (cues && soundInput.checked) playCues(cues);
      }).catch(() => { pendingSound = null; });
    }
  } catch {
    // Playback still works when the browser cannot open an audio device.
  }
}

function playCues(cues) {
  const startTime = soundContext.currentTime + .008;
  cues.forEach(({ type, notes }, index) => {
    for (const { hz, at, length } of notes) {
      const start = startTime + at + index * .018;
      const oscillator = soundContext.createOscillator();
      const envelope = soundContext.createGain();
      oscillator.type = type;
      oscillator.frequency.value = hz;
      envelope.gain.setValueAtTime(.001, start);
      envelope.gain.linearRampToValueAtTime(.31, start + .012);
      envelope.gain.exponentialRampToValueAtTime(.001, start + length);
      oscillator.connect(envelope).connect(soundOutput);
      activeTones.add(oscillator);
      oscillator.onended = () => {
        activeTones.delete(oscillator);
        oscillator.disconnect();
        envelope.disconnect();
      };
      oscillator.start(start);
      oscillator.stop(start + length);
    }
  });
}

function playTickSound(events, outcome) {
  if (!soundInput.checked || !soundContext || !soundOutput) return;
  // The final outcome takes priority over step sounds in the same tick.
  let cues;
  if (outcome) {
    cues = [soundCues[outcome]];
  } else if (events.some(({ stale }) => stale)) {
    cues = [soundCues.lost];
  } else {
    const actions = new Set(events.map(({ action }) => action));
    cues = [...actions].map((action) => soundCues[action]);
  }
  if (soundContext.state === "running") playCues(cues);
  else pendingSound = cues;
}

function stopSounds() {
  pendingSound = null;
  for (const oscillator of activeTones) oscillator.stop();
  activeTones.clear();
}

soundInput.addEventListener("change", () => {
  if (soundInput.checked) prepareSound();
  else stopSounds();
});

// PLAYBACK   One animation represents one tick. The simulation commits
// at the end of that move, so a Write changes the register on arrival.
// Pause freezes the same move. Step completes one tick and then stops.
let simulation;
let displayPlan = [];
let movement = null;
let playback = "idle";
let frame = null;
let lastTime = null;
const stateLabels = { idle: "Ready", running: "Running", stepping: "Stepping", paused: "Paused", done: "Complete" };
const runLabels = { idle: "Start", running: "Pause", stepping: "Pause", paused: "Resume", done: "Run again" };

function setPlayback(next) {
  playback = next;
  const state = byId("run-state");
  state.textContent = stateLabels[next];
  state.dataset.state = next === "stepping" ? "running" : next;
  byId("run-text").textContent = runLabels[next];
  const moving = next === "running" || next === "stepping";
  byId("run-icon").className = `button-symbol ${moving ? "pause" : "play"}`;
  byId("step").disabled = moving || next === "done";
  byId("reset").disabled = next === "idle";
  setupInputs.forEach((input) => { input.disabled = moving || next === "paused"; });
}

function stopFrames() {
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  lastTime = null;
}

function beginMove() {
  const assignments = chooseThreads(simulation);
  const stops = Array(simulation.config.threadCount).fill(null);
  assignments.forEach((thread, lane) => {
    if (thread) stops[thread.id - 1] = { lane, phase: thread.phase };
  });
  movement = { stops, assignments, elapsed: 0 };
}

function finishMove() {
  const events = advanceSimulation(simulation, movement.assignments);
  displayPlan = movement.stops;
  movement = null;
  appendEvents(events);
  showWrite(events);
  updateMeters();
  drawFloor();

  const { expected, counter, totalWrites } = simulation;
  const finished = totalWrites === expected;
  const matches = counter === expected;
  playTickSound(events, finished ? (matches ? "correct" : "incorrect") : null);
  if (finished) {
    setPlayback("done");
    const result = byId("result");
    result.className = matches ? "result" : "result danger";
    result.textContent = matches
      ? `Correct result · final count ${counter} of ${expected}`
      : `Race detected · final count ${counter} of ${expected}`;
    if (!matches && register.classList.contains("danger")) {
      clearTimeout(warningTimer);
      warning.hidden = false;
    }
  } else if (playback === "stepping") {
    setPlayback("paused");
  }
}

function animate(now) {
  frame = null;
  const delta = lastTime === null ? 0 : Math.min(now - lastTime, 50);
  lastTime = now;
  if (!movement) beginMove();
  const speed = speeds[Number(speedInput.value)];
  // Manual stepping stays responsive, even at the slowest playback setting.
  const rate = playback === "stepping" ? Math.max(2, speed) : speed;
  movement.elapsed += delta * rate;
  if (movement.elapsed >= tickDuration) finishMove();
  else drawFloor();

  if (playback === "running" || playback === "stepping") frame = requestAnimationFrame(animate);
  else lastTime = null;
}

function startFrames(next) {
  setPlayback(next);
  lastTime = null;
  frame = requestAnimationFrame(animate);
}

function revealFloorOnMobile() {
  // The transport stays reachable at the bottom on a narrow screen.
  // Bring a below-the-fold factory into view when a fresh run starts.
  const section = floor.closest("section");
  if (stackedLayout.matches && section.getBoundingClientRect().top > innerHeight * .28) {
    section.scrollIntoView({ behavior: reducedMotion.matches ? "instant" : "smooth" });
  }
}

function updateRange(input, value) {
  const fraction = (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min));
  input.style.setProperty("--range", `${fraction * 100}%`);
  byId(`${input.id}-value`).value = value;
}

function resetSimulation() {
  stopFrames();
  stopSounds();
  clearTimeout(warningTimer);
  simulation = createSimulation(readSettings());
  movement = null;
  displayPlan = Array(simulation.config.threadCount).fill(null);
  floor.classList.remove("shake");
  register.classList.remove("flash", "danger");
  impacts.forEach((effect) => effect.classList.remove("burst"));
  warning.hidden = true;
  const digit = element("span", "digit", "00");
  digit.id = "counter";
  glass.replaceChildren(digit);
  byId("register-note").textContent = "Waiting for a write";
  byId("result").textContent = "";
  const { config } = simulation;
  updateRange(threadInput, config.threadCount);
  updateRange(operationsInput, config.operations);
  byId("mode-hint").textContent = config.cores === 1
    ? "One CPU track · workers take turns"
    : "Two CPU tracks · workers can move in parallel";
  byId("mutex-description").textContent = config.useMutex ? "One worker inside at a time" : "Allow overlapping updates";
  clearTape();
  setPlayback("idle");
  updateMeters();
  drawFloor();
}

byId("run").addEventListener("click", () => {
  if (playback === "running" || playback === "stepping") {
    stopFrames();
    stopSounds();
    setPlayback("paused");
  } else {
    if (playback === "done") resetSimulation();
    if (playback === "idle") revealFloorOnMobile();
    prepareSound();
    startFrames("running");
  }
});
byId("step").addEventListener("click", () => {
  prepareSound();
  if (playback === "idle") revealFloorOnMobile();
  if (reducedMotion.matches) {
    setPlayback("stepping");
    if (!movement) beginMove();
    finishMove();
  } else {
    startFrames("stepping");
  }
});
byId("reset").addEventListener("click", () => {
  resetSimulation();
  byId("run").focus();
});
setupInputs.forEach((input) => input.addEventListener("input", resetSimulation));
speedInput.addEventListener("input", () => {
  const speed = speeds[Number(speedInput.value)];
  updateRange(speedInput, `${speed}×`);
  speedInput.setAttribute("aria-valuetext", `${speed} times speed`);
});

updateRange(speedInput, "1×");
resetSimulation();
resizeFloor();
new ResizeObserver(resizeFloor).observe(canvas);
reducedMotion.addEventListener("change", drawFloor);
