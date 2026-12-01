export type SystemMode = "auto" | "manual" | "error"; // sesuai topik MQTT system/status
export type ControlMode = "auto" | "manual"; // yang boleh dipilih operator
export type WateringSource = "auto" | "manual";
export type UserRole = "admin" | "viewer";

export interface User {
  name: string;
  role: UserRole;
}

export interface LoginResult {
  token: string;
  user: User;
}

// null = sensor tidak mengirim nilai (mis. DHT22 gagal baca)
export interface SensorReading {
  soilMoisture: number | null; // %
  soilTemp: number | null; // °C
  airTemp: number | null; // °C
  airHumidity: number | null; // %RH
  ph: number | null;
  ec: number | null; // mS/cm
  receivedAt: string; // ISO 8601, waktu data terakhir diterima backend
}

export interface SensorPoint {
  at: string; // ISO 8601
  soilMoisture: number | null;
  airTemp: number | null;
  airHumidity: number | null;
}

export interface ActiveWatering {
  zone: number; // 1..13
  startedAt: string; // ISO 8601
  durationSec: number;
  source: WateringSource;
}

export interface QueueItem {
  id: string; // dibutuhkan agar satu perintah bisa dibatalkan tanpa menghentikan yang lain
  zone: number;
  durationMin: number | null;
  source: WateringSource;
}

export interface SystemStatus {
  // Tersedia saat backend menggunakan telemetri JSON dari Main Controller.
  controller?: {
    valveCount: number;
    firmware: string | null;
    loraOk: boolean | null;
    sensorFresh: boolean | null;
    loraRssi: number | null;
    emergencyStop: boolean | null;
    queue: number[];
  };
  online: boolean; // main controller terhubung ke broker
  mode: SystemMode;
  active: ActiveWatering | null;
  queue: QueueItem[];
  nextSchedule: string | null; // "16:00"
  batteryVolt: number | null;
  uptimeSec: number | null;
  wifiRssi: number | null; // dBm
  lastError: string | null;
}

export interface HistoryEntry {
  id: number;
  zone: number;
  startedAt: string;
  durationMin: number;
  result: "selesai" | "dihentikan" | "error";
  source: WateringSource;
}

export interface ErrorLogEntry {
  id: number;
  at: string;
  message: string;
}

export interface ScheduleSettings {
  first: string;  // jadwal siram pertama, "08:00"
  second: string; // jadwal siram kedua, "16:00"
}

export interface WateringCommand {
  // Tanpa zone, siram seluruh jalur secara berurutan.
  zone?: number;
  durationMin: number;
}

export interface IrrigationApi {
  login(username: string, password: string): Promise<LoginResult>;
  getStatus(): Promise<SystemStatus>;
  getSensors(): Promise<SensorReading>;
  getSensorSeries(hours: number): Promise<SensorPoint[]>;
  getHistory(limit?: number): Promise<HistoryEntry[]>;
  getErrors(limit?: number): Promise<ErrorLogEntry[]>;
  getSchedule(): Promise<ScheduleSettings>;
  saveSchedule(s: ScheduleSettings): Promise<void>;
  startWatering(cmd: WateringCommand): Promise<void>;
  stopWatering(): Promise<void>;
  cancelQueued(id: string): Promise<void>;
  cancelAllQueued(): Promise<void>;
  setMode(mode: ControlMode): Promise<void>;
  subscribe(onChange: () => void): () => void; // mengembalikan fungsi unsubscribe
}
