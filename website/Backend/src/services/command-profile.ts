import { env } from "../env.js";

// Antrean lama tidak memiliki penanda. Hanya jalankan antrean milik protokol aktif.
export const startScope = env.MQTT_PROFILE === "controller-v2"
  ? "AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.controller')) = 'brmp01'"
  : "AND JSON_EXTRACT(payload, '$.controller') IS NULL";
