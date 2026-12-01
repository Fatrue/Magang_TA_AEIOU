import type { ControlMode, ScheduleSettings } from "../contract.js";
import { randomUUID } from "node:crypto";
import { env } from "../env.js";
import { conflict, ControllerRefused } from "../lib/HttpError.js";
import { getMqtt, publish } from "./client.js";
import { CONTROLLER, CONTROLLER_CMD, OUT } from "./topics.js";

async function controllerCommand(command: Record<string, string | number>): Promise<void> {
  const client = getMqtt();
  if (!client.connected) throw new ControllerRefused("Broker MQTT terputus. Perintah belum dikirim.");
  const id = randomUUID();
  await new Promise<void>((resolve, reject) => {
    function finish(error?: Error) {
      clearTimeout(timer);
      client.off("message", onAck);
      client.off("close", onDisconnect);
      if (error) reject(error); else resolve();
    }
    function onDisconnect() {
      finish(conflict("Perintah belum dikonfirmasi panel. Periksa status atau gunakan Hentikan Semua."));
    }
    function onAck(topic: string, data: Buffer, packet: { retain?: boolean }) {
      if (topic !== CONTROLLER.ack || packet.retain) return;
      let ack;
      try { ack = JSON.parse(data.toString()); } catch { return; }
      if (ack?.id !== id) return;
      if (ack.result === "accepted") finish();
      if (ack.result === "rejected") {
        const reasons: Record<string, string> = {
          mode_auto: "Untuk menyiram dari website, pilih mode Manual pada panel.",
          invalid_args: "Panel menolak nomor jalur atau durasi yang dipilih.",
          sequence_busy: "Panel sedang menjalankan penyiraman. Periksa antrean lalu coba lagi.",
        };
        finish(new ControllerRefused(reasons[ack.reason] ?? "Panel menolak perintah."));
      }
    }
    const timer = setTimeout(onDisconnect, 6000);
    // Dengarkan ACK langsung agar proses antrean yang sedang memegang kunci bisa selesai.
    client.on("message", onAck);
    client.once("close", onDisconnect);
    client.publish(CONTROLLER_CMD, JSON.stringify({ id, ...command }), { qos: 0, retain: false },
      err => { if (err) onDisconnect(); });
  });
}

export async function publishStart(zone: number, durationMin: number): Promise<void> {
  if (env.MQTT_PROFILE === "controller-v2") {
    return controllerCommand({ type: "MANUAL_VALVE", valve: zone, sec: Math.round(durationMin * 60) });
  }
  // Durasi lebih dulu, baru nomor valve. Kalau terbalik, firmware bisa
  // menerima perintah valve sementara durasi masih bernilai perintah lama.
  await publish(OUT.duration, String(durationMin));
  await publish(OUT.valve, String(zone));
}

export const publishStop = () => env.MQTT_PROFILE === "controller-v2"
  ? controllerCommand({ type: "STOP" }) : publish(OUT.stop, "1");

export const publishMode = (mode: ControlMode) => env.MQTT_PROFILE === "controller-v2"
  ? controllerCommand({ type: "SET_MODE", mode }) : publish(OUT.mode, mode.toUpperCase());

export const publishCancelQueue = (queueId: string) => publish(OUT.cancelQueue, queueId);

export const publishSchedule = (s: ScheduleSettings) =>
  publish(OUT.setSchedule, JSON.stringify({ first: s.first, second: s.second }));
