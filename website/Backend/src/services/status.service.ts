import type { RowDataPacket } from "mysql2";
import { pool } from "../db.js";
import { env } from "../env.js";
import { controllerStatus } from "../mqtt/controller-telemetry.js";
import { startScope } from "./command-profile.js";
import { commandDurationSecSql } from "../lib/command-duration.js";
import type { ActiveWatering, QueueItem, SystemMode, SystemStatus, WateringSource } from "../contract.js";
import { num, toHhMm, toIso } from "../lib/time.js";

export async function getSystemStatus(): Promise<SystemStatus> {
  if (env.MQTT_PROFILE === "controller-v2") {
    const status = controllerStatus();
    const webQueue = await readQueue(true);
    const physicalQueue: QueueItem[] = (status.controller?.queue ?? []).map(zone => ({
      id: `panel-${zone}`, zone, durationMin: null, source: status.mode === "manual" ? "manual" : "auto",
    }));
    // Saat controller mengakui perintah, satu jalur dapat muncul di kedua daftar.
    const awaiting = webQueue.find(item => item.outcome === "sent");
    status.queue = [
      ...physicalQueue.filter(item => item.zone !== awaiting?.zone),
      ...webQueue.filter(item => !(item.outcome === "sent" && item.zone === status.active?.zone)),
    ];
    return status;
  }
  const [statusRows] = await pool.execute<RowDataPacket[]>(
    `SELECT online, mode, next_schedule, uptime_sec, wifi_rssi, last_error
       FROM system_status WHERE id = 1`,
  );
  const s = statusRows[0];

  // Paling banyak satu baris, karena interlock hanya mengizinkan satu valve.
  const [activeRows] = await pool.execute<RowDataPacket[]>(
    `SELECT zone_id, started_at, planned_sec, source
       FROM watering_events
      WHERE result = 'berjalan'
      ORDER BY started_at DESC
      LIMIT 1`,
  );
  const a = activeRows[0];
  const active: ActiveWatering | null = a
    ? {
        zone: Number(a.zone_id),
        startedAt: toIso(a.started_at as Date) ?? new Date().toISOString(),
        durationSec: Number(a.planned_sec),
        source: a.source as WateringSource,
      }
    : null;

  const queue = await readQueue(false);

  return {
    online: Boolean(s?.online),
    mode: (s?.mode ?? "auto") as SystemMode,
    active,
    queue,
    nextSchedule: toHhMm((s?.next_schedule as string | null) ?? null),
    batteryVolt: null, // hapus baris ini bila sudah dihapus dari frontend
    uptimeSec: num(s?.uptime_sec),
    wifiRssi: num(s?.wifi_rssi),
    lastError: (s?.last_error as string | null) ?? null,
  };
}

async function readQueue(includeSent: boolean) {
  const states = includeSent ? "('queued','sent')" : "('queued')";
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT queue_id, zone_id, ${commandDurationSecSql} AS duration_sec, user_id, outcome
       FROM control_commands WHERE type = 'start' AND outcome IN ${states} ${startScope} ORDER BY created_at, id`,
  );
  return rows.map(r => ({
    id: String(r.queue_id), zone: Number(r.zone_id), durationMin: Number(r.duration_sec) / 60,
    source: (r.user_id === null ? "auto" : "manual") as WateringSource, outcome: String(r.outcome),
  }));
}

/** Dipanggil hanya dari jalur MQTT. REST tidak boleh mengubah tabel ini. */
export async function updateDeviceStatus(patch: {
  online?: boolean;
  mode?: SystemMode;
  nextSchedule?: string | null;
  uptimeSec?: number | null;
  wifiRssi?: number | null;
  lastError?: string | null;
}): Promise<void> {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const add = (col: string, val: string | number | null) => {
    sets.push(`${col} = ?`);
    values.push(val);
  };

  if (patch.online !== undefined) add("online", patch.online ? 1 : 0);
  if (patch.mode !== undefined) add("mode", patch.mode);
  if (patch.nextSchedule !== undefined) add("next_schedule", patch.nextSchedule ? `${patch.nextSchedule}:00` : null);
  if (patch.uptimeSec !== undefined) add("uptime_sec", patch.uptimeSec);
  if (patch.wifiRssi !== undefined) add("wifi_rssi", patch.wifiRssi);
  if (patch.lastError !== undefined) add("last_error", patch.lastError);
  if (sets.length === 0) return;

  await pool.execute(`UPDATE system_status SET ${sets.join(", ")} WHERE id = 1`, values);
}
