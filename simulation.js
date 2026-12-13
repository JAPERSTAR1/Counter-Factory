"use strict";

const byId = (id) => document.getElementById(id);
const threadInput = byId("threads");
const operationsInput = byId("operations");
const initialInput = byId("initial-counter");
const incrementInput = byId("increment");
const speedInput = byId("speed");
const mutexInput = byId("mutex");
const cpuInputs = [...document.querySelectorAll('[name="cpu-mode"]')];
const setupInputs = [threadInput, operationsInput, initialInput, incrementInput, mutexInput, ...cpuInputs];
const demoButtons = [...document.querySelectorAll("[data-demo]")];
const speeds = [.25, .5, .75, 1, 1.5, 2, 4];
const tickDuration = 760;
const laneSpacing = 58;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const stackedLayout = matchMedia("(max-width: 46rem)");
const colors = ["#3EE6C4", "#c5afff", "#FF5FD2", "#99d7ff", "#ffabbb", "#d2e899", "#d5dbff", "#ffcc9e"];
const phases = ["READ", "INCREMENT", "WRITE"];
const phaseColors = { READ: "#a7d9ff", INCREMENT: "#c8baff", WRITE: "#3EE6C4" };
const symbols = { READ: "R", WRITE: "W", ACQUIRE: "A", WAIT: "…", RELEASE: "U" };
const twoDigits = (number) => String(number).padStart(2, "0");
const workerName = (thread) => `T${thread.id}`;

function readSettings() {
  return {
    threadCount: Number(threadInput.value),
    operations: Number(operationsInput.value),
    initialCounter: initialInput.valueAsNumber,
    increment: incrementInput.valueAsNumber,
    multiCore: cpuInputs.find((input) => input.checked).value === "multi",
    useMutex: mutexInput.checked
  };
}

// The state below is the simulation. The factory drawing and event bubbles
// show its results. They never choose, randomize, or correct the counter.
function createSimulation(settings) {
  const config = { initialCounter: 0, increment: 1, ...settings, cores: settings.multiCore ? settings.threadCount : 1 };
  // Writes count operations. The counter measures the value those operations produce.
  const plannedWrites = config.threadCount * config.operations;
  return {
    config, counter: config.initialCounter, tick: 0, totalWrites: 0, cursor: 0,
    plannedWrites, lostUpdates: 0,
    expected: config.initialCounter + plannedWrites * config.increment,
    mutexOwner: null,
    waitQueue: [],
    threads: Array.from({ length: config.threadCount }, (_, index) => ({
      id: index + 1, phase: config.useMutex ? "ACQUIRE" : "READ", readValue: null, local: null, completed: 0
    }))
  };
}

function chooseThreads(state) {
  const { config, threads } = state;
  // A blocked worker becomes runnable when the mutex is free. The model
  // serves these workers in arrival order on their own CPU in Multi-core.
  const firstWaiter = state.mutexOwner ? null : state.waitQueue[0];
  if (config.multiCore) {
    return threads.map((thread) => {
      if (firstWaiter) return thread === firstWaiter ? thread : null;
      return thread.phase === "DONE" || state.waitQueue.includes(thread) ? null : thread;
    });
  }

  if (firstWaiter) return [firstWaiter];
  for (let scanned = 0; scanned < threads.length; scanned += 1) {
    const thread = threads[state.cursor];
    state.cursor = (state.cursor + 1) % threads.length;
    if (thread.phase === "DONE" || state.waitQueue.includes(thread)) continue;
    return [thread];
  }
  return [null];
}

function advanceSimulation(state, assignments = chooseThreads(state)) {
  const counterAtStart = state.counter;
  state.tick += 1;

  // In the race demo, same-tick reads share a snapshot. In the protected
  // demo, only the owner can read the counter or use the critical section.
  return assignments.flatMap((thread, lane) => {
    if (!thread) return [];
    const action = thread.phase;
    const event = { thread, lane, action, tick: state.tick, stale: false, before: null, after: null, detail: "" };
    if (action === "ACQUIRE") {
      acquire(state, thread, event);
    } else if (action === "RELEASE") {
      release(state, thread, event);
    } else if (action === "READ") {
      thread.readValue = state.config.useMutex ? state.counter : counterAtStart;
      thread.local = thread.readValue;
      thread.phase = "INCREMENT";
      event.after = thread.local;
      event.detail = `Copied ${thread.local} from the register.`;
    } else if (action === "INCREMENT") {
      const before = thread.local;
      thread.local += state.config.increment;
      thread.phase = "WRITE";
      event.after = thread.local;
      event.detail = `Private copy ${before} → ${thread.local} (+${state.config.increment}).`;
    } else {
      event.before = state.counter;
      event.after = thread.local;
      event.stale = thread.readValue !== state.counter;
      // A stale write loses one update, even if that update was worth more than one.
      if (event.stale) state.lostUpdates += 1;
      state.counter = thread.local;
      state.totalWrites += 1;
      thread.completed += 1;
      thread.phase = state.config.useMutex ? "RELEASE" : thread.completed === state.config.operations ? "DONE" : "READ";
      event.detail = `Register ${event.before} → ${event.after}.`;
      if (event.stale) event.detail += ` Stale read of ${thread.readValue} caused a lost update.`;
    }
    return [event];
  });
}

// A waiting worker stays on acquire until it owns the mutex. Its program
// advances to Read only after ownership has been granted.
function acquire(state, thread, event) {
  event.call = "acquire()";
  event.lockWasHeld = Boolean(state.mutexOwner);
  const nextWaiter = state.waitQueue[0];
  if (state.mutexOwner || (nextWaiter && nextWaiter !== thread)) {
    state.waitQueue.push(thread);
    event.action = "WAIT";
    event.result = "Blocked";
    event.detail = state.mutexOwner
      ? `${workerName(state.mutexOwner)} owns the mutex. This call waits until ${workerName(thread)} can acquire it.`
      : `${workerName(nextWaiter)} is next in the queue. ${workerName(thread)} waits for its turn.`;
    return;
  }

  const wasBlocked = state.waitQueue[0] === thread;
  if (wasBlocked) state.waitQueue.shift();
  state.mutexOwner = thread;
  thread.phase = "READ";
  thread.local = null;
  event.result = "Acquired";
  event.detail = wasBlocked
    ? `The waiting call returned. ${workerName(thread)} now owns the mutex and can read.`
    : `${workerName(thread)} acquired the mutex and can enter the critical section.`;
}

function release(state, thread, event) {
  state.mutexOwner = null;
  thread.phase = thread.completed === state.config.operations ? "DONE" : "ACQUIRE";
  event.call = "release()";
  event.result = "Released";
  event.detail = state.waitQueue.length
    ? `Released the mutex. ${workerName(state.waitQueue[0])} can now acquire it.`
    : "Released the mutex. It is now available.";
}

function runFinished(state) {
  return state.totalWrites === state.plannedWrites && !state.mutexOwner;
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
  return `Tick ${event.tick} · CPU ${event.lane + 1} · ${workerName(event.thread)} · ${eventAction(event)} · ${event.detail}`;
}

function eventAction(event) {
  return event.call ? `${event.call} → ${event.result}` : event.action;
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
    const symbol = event.action === "INCREMENT" ? `+${simulation.config.increment}` : symbols[event.action];
    bubble.append(element("span", "glyph", event.stale ? "!" : symbol), element("span", "thread-token", workerName(event.thread)));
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
let impacts = [];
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
    note.textContent = `${collisions.length} stale writes · ${collision.before} → ${finalWrite.after}`;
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
  const { expected, totalWrites, plannedWrites, lostUpdates, tick, mutexOwner, config } = simulation;
  byId("tick-label").textContent = `Tick ${twoDigits(tick)}`;
  byId("expected").textContent = twoDigits(expected);
  byId("writes").textContent = `${twoDigits(totalWrites)} / ${twoDigits(plannedWrites)}`;
  byId("lost").textContent = twoDigits(lostUpdates);
  byId("loss-meter").classList.toggle("danger", lostUpdates > 0);
  byId("gate").dataset.lock = mutexOwner ? "held" : config.useMutex ? "on" : "off";
  byId("lock-state").textContent = mutexOwner ? `${workerName(mutexOwner)} holds` : config.useMutex ? "Open" : "Off";
}

const flowStops = [...document.querySelectorAll("[data-phase]")];
const codeLines = [...document.querySelectorAll("[data-code]")];
const workerCode = byId("worker-code-title").closest("section");
const mutexImplementation = byId("mutex-implementation");
const codeLinks = byId("code-links");
const callViews = [...workerCode.querySelectorAll("[data-call]")].map((button) => {
  const { call } = button.dataset;
  const section = byId(button.getAttribute("aria-controls"));
  return { call, button, section, line: section.querySelector(".cpp-line"), arrow: codeLinks.querySelector(`[data-code-link="${call}"]`) };
});
const mutexStates = { off: "Off", ready: "Unlocked", held: "Locked" };
const threadPhases = { ACQUIRE: "Ready to acquire", READ: "Ready to read", INCREMENT: "Ready to increment", WRITE: "Ready to write", RELEASE: "Ready to release", DONE: "Finished" };
const codePhase = (action) => action === "WAIT" ? "ACQUIRE" : action;
let inspectedCall = null;
let workerCodeEvents = [];

function codeActor(thread, status, message) {
  const tag = element("span", `code-actor ${status}`, `${workerName(thread)} · ${message}`);
  tag.style.setProperty("--actor-color", colors[thread.id - 1]);
  return tag;
}

function drawCallLinks() {
  if (mutexImplementation.hidden) return;
  const panel = workerCode.getBoundingClientRect();
  if (!panel.width || !panel.height) return;
  codeLinks.setAttribute("viewBox", `0 0 ${panel.width} ${panel.height}`);
  for (const [index, { button, line, arrow }] of callViews.entries()) {
    const source = button.closest(".code-line").getBoundingClientRect();
    const target = line.getBoundingClientRect();
    const startX = source.right - panel.left + 1;
    const startY = button.getBoundingClientRect().top - panel.top + button.offsetHeight / 2;
    const targetX = target.right - panel.left + 1;
    const targetY = target.top - panel.top + 13;
    const railX = panel.width - 13 - index * 10;
    const tip = targetX + 6;
    arrow.querySelector("path").setAttribute("d", `M ${startX} ${startY} H ${railX} V ${targetY} H ${tip}`);
    arrow.querySelector("polygon").setAttribute("points", `${targetX},${targetY} ${tip},${targetY - 4} ${tip},${targetY + 4}`);
  }
}

function updateMutexCode() {
  const enabled = simulation.config.useMutex;
  mutexImplementation.hidden = !enabled;
  codeLinks.classList.toggle("is-hidden", !enabled);
  workerCode.classList.toggle("has-call-links", enabled);
  if (!enabled) return;

  const { mutexOwner, waitQueue } = simulation;
  const lockValue = byId("cpp-lock-value");
  lockValue.textContent = `locked = ${Boolean(mutexOwner)}`;
  lockValue.dataset.held = String(Boolean(mutexOwner));

  const latestCall = workerCodeEvents.find(({ action }) => action === "WAIT")
    ?? workerCodeEvents.find(({ call }) => call);
  const shownCall = inspectedCall ?? (latestCall ? codePhase(latestCall.action) : null);
  const explanation = {
    ACQUIRE: "The exchange sets the flag to true and returns the old value. False grants the lock. True keeps the worker waiting.",
    RELEASE: "The store sets locked to false so another worker can acquire it."
  };
  byId("cpp-explanation").textContent = explanation[shownCall]
    ?? "Select acquire() or release() to follow its arrow into the C++ code.";

  for (const { call, button, section, line, arrow } of callViews) {
    const matching = workerCodeEvents.filter(({ action }) => codePhase(action) === call);
    const actors = matching.map(({ action, thread, lockWasHeld }) => {
      if (action === "WAIT") return codeActor(thread, "waiting", lockWasHeld ? "old true · waits" : "waiting in queue");
      return codeActor(thread, "ran", action === "ACQUIRE" ? "old false · acquired" : "stored false");
    });
    const waiting = call === "ACQUIRE" ? waitQueue : [];
    for (const thread of waiting) {
      if (!matching.some((event) => event.thread === thread)) actors.push(codeActor(thread, "waiting", "waiting"));
    }

    const executed = matching.find(({ action }) => action !== "WAIT");
    const activeThread = executed?.thread ?? matching[0]?.thread;
    const active = Boolean(activeThread);
    const inspected = inspectedCall === call;
    const queued = !active && waiting.length > 0;
    button.setAttribute("aria-pressed", String(inspected));
    section.classList.toggle("inspected", inspected);
    line.classList.toggle("active", Boolean(executed));
    line.classList.toggle("waiting", !executed && waiting.length > 0);
    arrow.classList.toggle("active", active);
    arrow.classList.toggle("waiting", queued);
    arrow.classList.toggle("inspected", inspected);
    const colorThread = activeThread ?? waiting[0];
    arrow.style.setProperty("--link-color", colorThread ? colors[colorThread.id - 1] : "var(--lavender)");
    line.querySelector(".cpp-actors").replaceChildren(...actors);
  }
  drawCallLinks();
}

function updateWorkerCode(events) {
  workerCodeEvents = events;
  const { config, tick, waitQueue } = simulation;
  byId("code-tick").textContent = tick ? `Tick ${twoDigits(tick)}` : "Ready";
  byId("code-hint").textContent = config.useMutex
    ? "Only the owner runs lines 2–4. A blocked worker stays on line 1."
    : "Every worker can read, change its local copy, and write to the shared counter.";

  for (const line of codeLines) {
    const phase = line.dataset.code;
    line.hidden = !config.useMutex && (phase === "ACQUIRE" || phase === "RELEASE");
    const matching = events.filter(({ action }) => codePhase(action) === phase);
    const actors = matching.map(({ thread, action, stale, after }) => {
      const labels = { ACQUIRE: "acquired", WAIT: "waiting", READ: `read ${after}`, INCREMENT: `local ${after}`, WRITE: stale ? `stale write of ${after}` : `wrote ${after}`, RELEASE: "released" };
      const tone = action === "WAIT" ? "waiting" : stale ? "lost" : "ran";
      return codeActor(thread, tone, labels[action]);
    });
    if (phase === "ACQUIRE") {
      for (const thread of waitQueue) {
        if (!matching.some((event) => event.thread === thread)) {
          actors.push(codeActor(thread, "waiting", "waiting"));
        }
      }
    }
    line.classList.toggle("current", matching.some(({ action }) => action !== "WAIT"));
    line.classList.toggle("has-waiter", phase === "ACQUIRE" && waitQueue.length > 0);
    line.classList.toggle("stale", matching.some((event) => event.stale));
    line.querySelector(".code-actors").replaceChildren(...actors);
  }
  updateMutexCode();
}

function updateInspector(events = []) {
  const { mutexOwner, waitQueue, config } = simulation;
  const status = mutexOwner ? "held" : config.useMutex ? "ready" : "off";
  byId("mutex-inspector").dataset.state = status;
  byId("mutex-status").textContent = mutexStates[status];
  byId("mutex-owner").textContent = mutexOwner ? workerName(mutexOwner) : "None";
  byId("mutex-waiting").textContent = waitQueue.length ? waitQueue.map(workerName).join(", ") : "None";
  byId("mutex-counter").textContent = simulation.counter;
  byId("register").classList.toggle("protected", Boolean(mutexOwner));
  byId("critical-label").textContent = config.useMutex ? "Critical section" : "Unprotected update";
  document.querySelector(".timeline").dataset.mutex = config.useMutex ? "on" : "off";
  for (const stop of flowStops) {
    stop.classList.toggle("current", events.some(({ action }) => action === stop.dataset.phase));
  }

  byId("thread-states").replaceChildren(...simulation.threads.map((thread) => {
    const item = element("li", "thread-state");
    const title = element("strong", "", workerName(thread));
    title.style.color = colors[thread.id - 1];
    const owner = thread === mutexOwner;
    const blocked = waitQueue.includes(thread);
    item.dataset.workerState = owner ? "owner" : blocked ? "blocked" : "ready";
    const statusText = blocked ? "Blocked in acquire()" : `${owner ? "Owner · " : ""}${threadPhases[thread.phase]}`;
    const trackLabel = config.multiCore ? `CPU ${thread.id} · ` : "";
    item.append(title, element("span", "", statusText), element("small", "", `${trackLabel}Private copy ${thread.local ?? "—"}`));
    return item;
  }));

  byId("latest-title").textContent = events.length ? `Tick ${twoDigits(simulation.tick)}` : "Next step";
  const rows = events.map((event) => {
    const item = element("li", "latest-event");
    if (event.stale || event.action === "WAIT") item.dataset.attention = "true";
    item.append(
      element("strong", "", `${workerName(event.thread)} · ${eventAction(event)}`),
      element("span", "", event.detail)
    );
    return item;
  });
  byId("latest-events").replaceChildren(...(rows.length ? rows : [element("li", "", config.useMutex ? "Step to let a worker call acquire()." : "Step to let a worker read the shared register.")]));
  updateWorkerCode(events);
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
  const { multiCore, cores } = simulation.config;
  const firstLaneY = multiCore ? h - 53 - (cores - 1) * laneSpacing : h - 141;
  return {
    w, h, small, multiCore,
    railStart: small ? 11 : 24,
    railEnd: w - (small ? 11 : 24),
    stations: [w * (small ? .225 : .255), w * .5, w * (small ? .785 : .745)],
    stationY: firstLaneY - (multiCore ? 62 : 90),
    beltYs: Array.from({ length: cores }, (_, lane) => firstLaneY + lane * laneSpacing),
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
    const x = g.stations[0] - (g.small ? 24 : 66);
    const top = g.beltYs[0] - 24;
    const end = g.beltYs.at(-1) + 23;
    rounded(x - 4, top, 8, end - top, 2, "#393458", "#8176a5");
    for (const y of g.beltYs) {
      rounded(x - 8, y - 20, 16, 6, 2, "#51427d", "#b29bff");
      rounded(x - 8, y + 14, 16, 6, 2, "#51427d", "#b29bff");
    }
    const lamp = held ? "#c5afff" : "#3EE6C4";
    dot(x, top - 5, 3, lamp);
    if (!g.small) {
      label("ACQUIRE", x, top - 13, lamp, 10);
      label("RELEASE", g.railEnd - 64, top - 13, "#c5afff", 10);
    }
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
  if (g.multiCore) {
    const color = colors[index];
    rounded(left + 6, y - 36, 78, 15, 3, "#101631", `${color}a0`);
    label(`CPU ${index + 1} · T${index + 1}`, left + 45, y - 28, color, 9);
  } else {
    rounded(left + 5, y - 10, g.small ? 47 : 60, 20, 3, "#101631", "#71669e");
    label("CPU 1", left + (g.small ? 28 : 35), y, "#e8ecf8", g.small ? 10 : 11);
  }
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
  const done = thread.phase === "DONE";
  const waiting = simulation.waitQueue.includes(thread);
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
    const bubbleWidth = Math.max(17, 10 + 6 * text.length);
    const bubbleX = Math.min(13, 33 - bubbleWidth);
    rounded(bubbleX, -24, bubbleWidth, 15, 6, "#11132a", color);
    label(text, bubbleX + bubbleWidth / 2, -16, color, 10);
  } else if (done) {
    dot(16, -13, 4, "#3EE6C4");
  }
  ctx.restore();
}

function stopPosition(g, thread, stop) {
  if (!stop && !g.multiCore) return dockPosition(g, thread.id);

  let phase = stop?.phase;
  if (!phase && simulation.waitQueue.includes(thread)) phase = "ACQUIRE";
  if (!phase && thread.phase === "DONE") phase = simulation.config.useMutex ? "RELEASE" : "WRITE";
  let x = g.stations[phases.indexOf(phase)] ?? g.railStart + (g.small ? 22 : 37);
  if (phase === "ACQUIRE") x = g.stations[0] - (g.small ? 24 : 66);
  if (phase === "RELEASE") x = g.railEnd - (g.small ? 21 : 64);
  const lane = g.multiCore ? thread.id - 1 : stop.lane;
  return { x, y: g.beltYs[lane], scale: g.small ? .91 : 1.16 };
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
  if (g.multiCore) return between(start, end, smooth(progress));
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
  if (!g.multiCore) drawDock(g);

  const placements = simulation.threads.map((thread) => {
    const index = thread.id - 1;
    const next = target[index];
    const position = robotPosition(g, thread, displayPlan[index], next, progress);
    return { thread, position, active: g.multiCore ? Boolean(next) : position.y < g.dockY - 18 };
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
  ACQUIRE: { type: "triangle", notes: [{ hz: 420, at: 0, length: .09 }] },
  RELEASE: { type: "sine", notes: [{ hz: 310, at: 0, length: .09 }] },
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
    cues = [...actions].map((action) => soundCues[action]).filter(Boolean);
  }
  if (!cues.length) return;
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
  updateInspector(events);
  drawFloor();

  const { expected, counter } = simulation;
  const finished = runFinished(simulation);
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
  // Keep the worker code in view next to the fixed Step controls on mobile.
  const section = byId("worker-code-title").closest("section");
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
  // Leave the field editable while the user types a number (including a minus sign).
  const preview = byId("counter-preview");
  const invalid = !initialInput.validity.valid || !incrementInput.validity.valid;
  byId("run").disabled = invalid;
  if (invalid) {
    byId("step").disabled = true;
    preview.textContent = !initialInput.validity.valid
      ? "Enter a whole number from -99999 to 99999 for the initial counter."
      : "Enter a whole number from 1 to 9999 for the increment.";
    return;
  }
  stopFrames();
  stopSounds();
  clearTimeout(warningTimer);
  simulation = createSimulation(readSettings());
  inspectedCall = null;
  movement = null;
  displayPlan = Array(simulation.config.threadCount).fill(null);
  floor.classList.remove("shake");
  register.classList.remove("flash", "danger");
  warning.hidden = true;
  const digit = element("span", "digit", twoDigits(simulation.counter));
  digit.id = "counter";
  glass.replaceChildren(digit);
  byId("register-note").textContent = "Waiting for a write";
  byId("result").textContent = "";
  const { config } = simulation;
  preview.textContent = `${config.initialCounter} + ${simulation.plannedWrites} × ${config.increment} = ${simulation.expected}`;
  byId("increment-code").textContent = `local = local + ${config.increment}`;
  byId("increment-glyph").textContent = `+${config.increment}`;
  glass.classList.toggle("compact", Math.max(String(config.initialCounter).length, String(simulation.expected).length) > 4);
  // In Multi-core the lanes replace the dispatch dock. Each extra CPU adds
  // one lane's height while the shared register stays in the same position.
  const heightAdjustment = config.multiCore ? (config.cores - 3) * laneSpacing : 0;
  floor.style.setProperty("--lane-height-adjustment", `${heightAdjustment}px`);
  impacts = Array.from({ length: config.cores }, () => element("span", "impact"));
  byId("impacts").replaceChildren(...impacts);
  updateRange(threadInput, config.threadCount);
  updateRange(operationsInput, config.operations);
  byId("mode-hint").textContent = config.multiCore
    ? `${config.cores} ${config.cores === 1 ? "CPU track" : "CPU tracks"} · one per worker`
    : "One CPU track · workers take turns";
  byId("mutex-description").textContent = config.useMutex ? "Protect Read through Write" : "Allow overlapping updates";
  const mode = config.useMutex ? "lock" : "race";
  byId("demo-hint").textContent = config.threadCount === 1
    ? "A single worker has no other thread competing for the counter."
    : config.useMutex ? "Watch workers wait while the owner updates the counter."
      : "Follow workers reading the same value before any of them writes.";
  for (const button of demoButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.demo === mode));
  }
  clearTape();
  setPlayback("idle");
  updateMeters();
  updateInspector();
  resizeFloor();
}

for (const button of demoButtons) {
  button.addEventListener("click", () => {
    const { demo } = button.dataset;
    mutexInput.checked = demo !== "race";
    resetSimulation();
  });
}

for (const { call, button, line } of callViews) {
  button.addEventListener("click", () => {
    inspectedCall = inspectedCall === call ? null : call;
    updateMutexCode();
    const visibleBottom = innerHeight - (stackedLayout.matches ? 70 : 12);
    if (inspectedCall && line.getBoundingClientRect().bottom > visibleBottom) {
      line.scrollIntoView({ behavior: reducedMotion.matches ? "instant" : "smooth", block: "center" });
    }
  });
}

function pauseSimulation() {
  stopFrames();
  stopSounds();
  setPlayback("paused");
}

// Pause on the current tick so the reader can return to the same demonstration.
const manual = byId("manual");
const manualView = byId("manual-view");
byId("show-manual").addEventListener("click", () => {
  if (playback === "running" || playback === "stepping") pauseSimulation();
  // Some mobile PDF viewers only show page one. Use the reflowable edition there.
  const useReader = stackedLayout.matches || !navigator.pdfViewerEnabled;
  manualView.src = useReader ? "./guide/index.html" : byId("download-manual").href + "#view=FitH";
  manual.showModal();
});
byId("close-manual").addEventListener("click", () => manual.close());
manual.addEventListener("close", () => manualView.removeAttribute("src"));

byId("run").addEventListener("click", () => {
  if (playback === "running" || playback === "stepping") {
    pauseSimulation();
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
new ResizeObserver(resizeFloor).observe(canvas);
new ResizeObserver(drawCallLinks).observe(workerCode);
reducedMotion.addEventListener("change", drawFloor);
