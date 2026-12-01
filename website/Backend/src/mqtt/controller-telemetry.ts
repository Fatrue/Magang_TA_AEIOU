import { z } from "zod";
import type { ActiveWatering, SystemStatus } from "../contract.js";
import { pool } from "../db.js";
import { env } from "../env.js";
import { logger } from "../lib/logger.js";
import { CONTROLLER } from "./topics.js";

// Kontrak publishSensor() dan publishStatus() firmware 2.6.2-uji.
const percentage = z.number().min(0).max(100).nullable();
const temperature = z.number().min(-40).max(85).nullable();
const clock = z.number().int().nonnegative();
const sensorPacket = z.object({
  ts: clock, soil_moisture: percentage, soil_temp: temperature,
  air_temp: temperature, air_hum: percentage,
  rssi: z.number(), batt_v: z.number().nonnegative(),
});
const valve = z.number().int().min(1).max(13);
const statusPacket = z.object({
  ts: clock, online: z.boolean(), mode: z.enum(["auto", "manual"]),
  emergency_stop: z.boolean(), active_valve: z.union([z.literal(0), valve]),
  valve_remaining_s: z.number().int().nonnegative(), queue: z.array(valve),
  batt_v: z.number().nonnegative(), lora_ok: z.boolean(),
  sensor_fresh: z.boolean(), fw: z.string(),
});

type Info = NonNullable<SystemStatus["controller"]>;
const emptyInfo = (): Info => ({
  valveCount: env.CONTROLLER_VALVE_COUNT,
  firmware: null, loraOk: null, sensorFresh: null,
  loraRssi: null, emergencyStop: null, queue: [],
});
let info = emptyInfo();
let seenAt = 0;
let mode: SystemStatus["mode"] = "auto";
let battery: number | null = null;
let active: ActiveWatering | null = null;

export function controllerOffline(): boolean {
  const changed = seenAt !== 0;
  seenAt = 0;
  active = null;
  battery = null;
  info = emptyInfo();
  return changed;
}

export function controllerTimedOut(): boolean {
  return seenAt !== 0 && Date.now() - seenAt > env.OFFLINE_AFTER_MS && controllerOffline();
}

export function controllerStatus(): SystemStatus {
  const online = seenAt !== 0 && Date.now() - seenAt <= env.OFFLINE_AFTER_MS;
  return {
    online, mode, active: online ? active : null, queue: [], nextSchedule: null,
    batteryVolt: online ? battery : null, uptimeSec: null, wifiRssi: null, lastError: null,
    controller: online ? { ...info, queue: [...info.queue] } : emptyInfo(),
  };
}

function decode<T>(schema: z.ZodType<T>, text: string, topic: string): T | undefined {
  try {
    const decoded = schema.safeParse(JSON.parse(text));
    if (decoded.success) return decoded.data;
  } catch { /* pesan bukan JSON */ }
  logger.warn({ topic }, "Format telemetri Main Controller tidak sesuai");
}

// Sampel memakai waktu UTC milik controller. Saat RTC belum sinkron, gunakan waktu terima.
function sampleTime(seconds: number, received: number): Date {
  const stamp = seconds * 1000;
  if (stamp < Date.UTC(2020, 0, 1) || stamp > received + 60_000) return new Date(received);
  return new Date(stamp);
}

export async function receiveControllerPacket(
  topic: string, text: string, retained: boolean,
): Promise<"status" | "sensor" | undefined> {
  if (topic === CONTROLLER.lwt && text === "offline") {
    controllerOffline();
    return "status";
  }
  // Kedua topik status dan LWT bisa diputar ulang saat backend kembali tersambung.
  // Tunggu kiriman langsung sebelum menandai perangkat sedang menyala.
  if (retained) return;
  const now = Date.now();
  if (topic === CONTROLLER.lwt && text === "online") {
    seenAt = now;
    return "status";
  }
  if (topic === CONTROLLER.status) {
    const packet = decode(statusPacket, text, topic);
    if (!packet) return;
    if (!packet.online) {
      controllerOffline();
      return "status";
    }
    seenAt = now;
    mode = packet.mode;
    battery = packet.batt_v;
    info = {
      valveCount: env.CONTROLLER_VALVE_COUNT,
      firmware: packet.fw, loraOk: packet.lora_ok, sensorFresh: packet.sensor_fresh,
      loraRssi: info.loraRssi, emergencyStop: packet.emergency_stop, queue: packet.queue,
    };
    // Controller melaporkan sisa durasi, bukan waktu mulai. Mulai hitung mundur
    // dari saat laporan diterima dan selaraskan lagi pada paket status berikutnya.
    active = packet.active_valve === 0 ? null : {
      zone: packet.active_valve, durationSec: packet.valve_remaining_s,
      startedAt: new Date(now).toISOString(), source: packet.mode,
    };
    return "status";
  }
  if (topic !== CONTROLLER.sensor) return;
  const packet = decode(sensorPacket, text, topic);
  if (!packet) return;
  seenAt = now;
  battery = packet.batt_v;
  info.loraRssi = packet.rssi;
  // ESP dapat menerbitkan ulang angka lama setelah node LoRa terputus.
  if (info.sensorFresh === false || info.loraOk === false) return "status";
  await pool.execute(
    `INSERT INTO sensor_readings (node_id, soil_moisture, soil_temp, air_temp, air_humidity, received_at)
     VALUES ('brmp01', ?, ?, ?, ?, ?)`,
    [packet.soil_moisture, packet.soil_temp, packet.air_temp, packet.air_hum, sampleTime(packet.ts, now)],
  );
  return "sensor";
}
