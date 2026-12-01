import type {
  ActiveWatering, ControlMode, ErrorLogEntry, HistoryEntry, IrrigationApi,
  QueueItem, ScheduleSettings, SensorPoint, WateringSource,
} from "../types";
import { MAX_WATERING_SEC, MIN_WATERING_SEC, ZONES } from "../lib/zones";

// Server tiruan di memori. Hilang saat halaman di-refresh (normal).
const bootTime = Date.now();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

let mode: ControlMode = "auto";
let active: ActiveWatering | null = null;
type MockQueueItem = QueueItem & { durationMin: number };
let queue: MockQueueItem[] = [];
const history: HistoryEntry[] = [];
let nextId = 1;
let nextQueueId = 1;

// Gangguan yang bisa dinyalakan dari Console browser. Tanpa ini, mode tiruan selalu
// "sehat" sehingga banner offline/error/data-basi tidak pernah bisa dilihat atau diuji.
const fault = { offline: false, error: null as string | null, staleMin: 0, batteryVolt: 12.9 as number | null };
const errors: ErrorLogEntry[] = [{ id: 1, at: new Date(bootTime - 3 * 3600_000).toISOString(), message: "Sensor timeout (contoh data)" }];
let schedule: ScheduleSettings = { first: "08:00", second: "16:00" };
//
function begin(zone: number, durationMin: number, source: WateringSource) {
  active = { zone, startedAt: new Date().toISOString(), durationSec: Math.round(durationMin * 60), source };
}

function finish(result: HistoryEntry["result"]) {
  if (!active) return;
  history.unshift({
    id: nextId++, zone: active.zone, startedAt: active.startedAt,
    durationMin: Math.min(active.durationSec, Math.max(0, Math.floor((Date.now() - Date.parse(active.startedAt)) / 1000))) / 60, result, source: active.source,
  });
  active = null;
  const next = queue.shift(); // antrean berikutnya langsung jalan
  if (next) begin(next.zone, next.durationMin, next.source); // sumber asli dipertahankan, jangan dipaksa "manual"
}

setInterval(() => {
  if (active && Date.now() - Date.parse(active.startedAt) >= active.durationSec * 1000) {
    finish("selesai");
    emit();
  }
}, 1000);

function nextScheduleTime(): string {
  const now = new Date();
  const cur = now.getHours() * 60 + now.getMinutes();
  const list = [schedule.first, schedule.second]
    .map((t) => { const [h, m] = t.split(":").map(Number); return { t, v: h * 60 + m }; })
    .sort((a, b) => a.v - b.v);
  return (list.find((x) => x.v > cur) ?? list[0]).t;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export const mockApi: IrrigationApi = {
  async login(username, password) {
    if (username === "admin" && password === "admin123") return { token: "mock-admin", user: { name: "Admin", role: "admin" } };
    if (username === "viewer" && password === "viewer123") return { token: "mock-viewer", user: { name: "Pengamat", role: "viewer" } };
    throw new Error("Username atau password salah");
  },
  async getStatus() {
    return {
      online: !fault.offline,
      mode: fault.error ? "error" : mode,
      active: active && { ...active },
      queue: [...queue],
      nextSchedule: nextScheduleTime(), batteryVolt: fault.batteryVolt,
      uptimeSec: Math.floor((Date.now() - bootTime) / 1000), wifiRssi: fault.offline ? null : -58,
      lastError: fault.error,
    };
  },
  async getSensors() {
    const wave = Math.sin(Date.now() / 120000);
    return {
      soilMoisture: round1(42 + 6 * wave), soilTemp: round1(28.4 + wave), airTemp: round1(29 + 2 * wave),
      airHumidity: round1(72 - 5 * wave), ph: 6.8, ec: 1.2,
      receivedAt: new Date(Date.now() - fault.staleMin * 60_000).toISOString(),
    };
  },
  async getSensorSeries(hours) {
    const step = 10 * 60_000; // 10 menit
    const n = Math.round((hours * 3600_000) / step);
    const now = Date.now();
    const points: SensorPoint[] = [];
    for (let i = 0; i < n; i++) {
      points.push({
        at: new Date(now - (n - i) * step).toISOString(),
        soilMoisture: round1(50 + 12 * Math.sin(i / 9)),
        airTemp: round1(28 + 5 * Math.sin(i / 20 + 1)),
        airHumidity: round1(70 - 12 * Math.sin(i / 20 + 1)),
      });
    }
    return points;
  },
  async getHistory(limit = 20) { return history.slice(0, limit); },
  async getErrors(limit = 50) { return errors.slice(0, limit); },
  async getSchedule() { return { ...schedule }; },
  async saveSchedule(s) { schedule = { ...s }; emit(); },
  async startWatering({ durationMin, zone }) {
    const seconds = durationMin * 60;
    if (!Number.isFinite(seconds) || seconds < MIN_WATERING_SEC || seconds > MAX_WATERING_SEC || Math.abs(seconds - Math.round(seconds)) > 0.000001) throw new Error("Durasi harus 30 detik sampai 5 menit per jalur.");
    if (fault.offline) throw new Error("Controller offline, perintah tidak terkirim");
    if (fault.error) throw new Error("Sistem dalam kondisi ERROR, perintah ditolak");
    if (zone === undefined && (active || queue.length)) {
      throw new Error("Selesaikan atau hentikan penyiraman sebelum memulai Semua Jalur.");
    }
    if (zone !== undefined && !ZONES.includes(zone)) throw new Error("Jalur penyiraman tidak valid.");
    const targets = zone === undefined ? ZONES : [zone];
    queue.push(...targets.map((target): MockQueueItem => ({ id: `q${nextQueueId++}`, zone: target, durationMin, source: "manual" })));
    if (!active) {
      const first = queue.shift()!;
      begin(first.zone, first.durationMin, first.source);
    }
    emit();
  },
  async stopWatering() {
    queue = []; // CANCEL = hentikan yang aktif dan batalkan antrean (asumsi, samakan dengan firmware)
    finish("dihentikan");
    emit();
  },
  async cancelQueued(id) {
    queue = queue.filter((q) => q.id !== id);
    emit();
  },
  async cancelAllQueued() {
    queue = [];
    emit();
  },
  async setMode(m) {
    mode = m;
    emit();
  },
  subscribe(fn) {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  },
};

// Hanya saat `npm run dev`. Tidak ikut ke build produksi.
if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).mock = {
    offline: (on = true) => { fault.offline = on; emit(); },
    error: (msg: string | null = "Valve timeout (simulasi)") => { fault.error = msg; emit(); },
    stale: (minutes = 20) => { fault.staleMin = minutes; emit(); },
    battery: (v: number | null = 12.1) => { fault.batteryVolt = v; emit(); },
    reset: () => { fault.offline = false; fault.error = null; fault.staleMin = 0; fault.batteryVolt = 12.9; emit(); },
  };
  console.info("[mock] Simulasi gangguan: mock.offline() · mock.error() · mock.stale(20) · mock.battery(12.1) · mock.battery(4.2) · mock.reset()");
}
