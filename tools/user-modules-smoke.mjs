import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const source = fs.readFileSync(path.join(root, "app/src/main/assets/user-modules.js"), "utf8");
const store = new Map();
const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  Blob: class {},
  Worker: class {},
  URL: { createObjectURL: () => "blob:smoke", revokeObjectURL() {} },
  localStorage: {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value))
  }
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(source, sandbox);
const U = sandbox.MultiSynth?.UserModules;
if (!U) throw new Error("UserModules runtime did not load");

const definition = {
  id: "user-smoke-module",
  name: "SMOKE MODULE",
  color: "#8fd6c8",
  controls: [{ id: "level", control: "knob", label: "LEVEL", min: 0, max: 1, default: 0.25, step: 0.01, x: 20, y: 40 }],
  graph: {
    nodes: [
      { id: "osc1", type: "osc", x: 220, y: 40, params: { wave: "square", frequency: 110, detune: 0 } },
      { id: "filter1", type: "filter", x: 220, y: 200, params: { type: "highpass", cutoff: 1200, q: 1 } },
      { id: "gain1", type: "gain", x: 460, y: 200, params: { gain: 0.5 } },
      { id: "output1", type: "output", x: 700, y: 200, params: { level: 0.8 } }
    ],
    wires: [
      { kind: "audio", from: "osc1", to: "filter1" },
      { kind: "audio", from: "filter1", to: "gain1" },
      { kind: "audio", from: "gain1", to: "output1" },
      { kind: "control", from: "level", to: "filter1", param: "cutoff" }
    ]
  },
  script: "function tick(state) { return { 'gain1.gain': state.level }; }"
};

const normalized = U.normalize(definition);
U.validate(normalized);
if (normalized.graph.nodes.find(n => n.id === "osc1").params.wave !== "square") throw new Error("oscillator enum was not normalized");
if (normalized.graph.nodes.find(n => n.id === "filter1").params.type !== "highpass") throw new Error("filter enum was not normalized");
if (normalized.controls[0].x !== 20) throw new Error("control layout was not preserved");
if (normalized.graph.wires.length !== 4) throw new Error("valid wires were not preserved");

for (const broken of [
  { ...normalized, controls: [] },
  { ...normalized, graph: { ...normalized.graph, nodes: normalized.graph.nodes.filter(n => n.type !== "output") } }
]) {
  let rejected = false;
  try { U.validate(broken); } catch (_) { rejected = true; }
  if (!rejected) throw new Error("invalid user module passed validation");
}

const row = U.row(normalized);
if (row.editorUrl !== "user-module.html") throw new Error("user module editor URL is wrong");
if (U.isCustom("live-wire") || !U.isCustom("user-smoke-module")) throw new Error("custom module id guard is wrong");
let overwroteBuiltin = false;
try { U.save({ ...normalized, id: "live-wire" }); } catch (_) { overwroteBuiltin = true; }
if (!overwroteBuiltin) throw new Error("built-in module was allowed through the user-module save path");
if (!row.capabilities.includes("audioOutput") || !row.capabilities.includes("generator")) throw new Error("user module capability row is wrong");
if (!U.workerSource().includes("__tick") || !U.workerSource().includes("fetch")) throw new Error("script worker guard is missing");

const param = () => ({ value: 0, setTargetAtTime(value) { this.value = value; } });
const node = extra => ({ connect() { return this; }, disconnect() {}, ...extra });
const context = {
  sampleRate: 48000,
  currentTime: 0,
  state: "running",
  createGain: () => node({ gain: param() }),
  createOscillator: () => node({ frequency: param(), detune: param(), start() {}, stop() {} }),
  createBiquadFilter: () => node({ frequency: param(), Q: param(), type: "lowpass" }),
  createDelay: () => node({ delayTime: param() }),
  createBufferSource: () => node({ buffer: null, loop: false, start() {}, stop() {} }),
  createBuffer: (channels, length) => ({ getChannelData: () => new Float32Array(length) })
};
let output = null;
const runtime = U.build({ ...normalized, script: "" }, { context, connectOutput: value => { output = value; } });
if (!output) throw new Error("user module did not expose an output");
runtime.setState({ level: 0.5 });
const params = runtime.params;
if (!(params["filter1.cutoff"] > 1200)) throw new Error("control mapping did not move the cutoff");
if (Math.abs(params["gain1.gain"] - 0.5) > 1e-6) throw new Error("control mapping did not move the gain");
runtime.destroy();

console.log("user module smoke passed — normalize, validate, manifest row, graph compile, control mapping, script guard");
