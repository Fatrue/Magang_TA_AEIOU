import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { after, mock, test } from 'node:test';

process.env.MQTT_PROFILE = 'controller-v2';

// Pakai layanan baca yang sama dengan API. Seluruh baris sensor dan status
// hanya hidup selama pengujian, tanpa koneksi ke broker atau MySQL pengguna.
const db = new DatabaseSync(':memory:');
after(() => db.close());
db.exec(`
  CREATE TABLE sensor_readings (node_id, soil_moisture, soil_temp, air_temp,
    air_humidity, ph, ec, received_at NOT NULL);
  CREATE TABLE system_status (id PRIMARY KEY, online, mode, next_schedule,
    uptime_sec, wifi_rssi, last_error, updated_at);
  INSERT INTO system_status (id, online, mode) VALUES (1, 0, 'auto');
  CREATE TABLE watering_events (id INTEGER PRIMARY KEY, zone_id, command_id,
    source, queue_id, started_at, ended_at, planned_sec, actual_sec, result);
  CREATE TABLE control_commands (id INTEGER PRIMARY KEY, type, outcome,
    duration_min, zone_id, queue_id, user_id, payload, created_at, mode, reject_reason);
`);
db.function('JSON_UNQUOTE', value => value);
db.function('NOW', { varargs: true }, () => new Date().toISOString());
db.function('UTC_TIMESTAMP', { varargs: true }, () => new Date().toISOString());

const pool = {
  async execute(sql, parameters = []) {
    const statement = db.prepare(sql.replace(/ FOR UPDATE/g, '').replace(/TIMESTAMPDIFF\(SECOND, started_at, NOW\(3\)\)/g, '0'));
    const values = parameters.map(v => v instanceof Date ? v.toISOString() : v);
    return [/^\s*SELECT/i.test(sql) ? statement.all(...values) : statement.run(...values)];
  },
  async getConnection() {
    return { execute: this.execute, beginTransaction: () => db.exec('BEGIN'),
      commit: () => db.exec('COMMIT'), rollback: () => db.exec('ROLLBACK'), release() {} };
  },
};
mock.module('../dist/db.js', { exports: { pool } });
mock.module('../dist/env.js', { exports: { env: {
  NODE_ENV: 'test', MQTT_PROFILE: 'controller-v2', CONTROLLER_VALVE_COUNT: 2, SENSOR_WRITE_MS: 1, OFFLINE_AFTER_MS: 120_000,
} } });
const sensorNotice = mock.fn();
const statusNotice = mock.fn();
mock.module('../dist/realtime/socket.js', { exports: {
  broadcastSensors: sensorNotice, broadcastStatus: statusNotice,
} });
const client = new EventEmitter();
const sentCommands = [];
client.connected = true;
let rejectNext = false;
client.publish = (topic, text, options, callback) => {
  assert.equal(topic, 'irigasi/brmp01/cmd');
  assert.equal(options.retain, false);
  const cmd = JSON.parse(text);
  sentCommands.push(cmd);
  callback(null);
  client.emit('message', 'irigasi/brmp01/ack', Buffer.from(JSON.stringify({
    id: cmd.id, result: rejectNext ? 'rejected' : 'accepted', reason: 'invalid_args',
  })), { retain: false });
  rejectNext = false;
};
mock.module('../dist/mqtt/client.js', { exports: { getMqtt: () => client, publish: () => assert.fail('topik lama') } });
const { startWatering, stopWatering } = await import('../dist/services/watering.service.js');
const { handleMessage } = await import('../dist/mqtt/inbound.js');
const { getLatestSensors } = await import('../dist/services/sensors.service.js');
const { getSystemStatus } = await import('../dist/services/status.service.js');
const { SUBSCRIPTIONS } = await import('../dist/mqtt/topics.js');

const topic = suffix => `irigasi/brmp01/${suffix}`;
const nowSec = () => Math.floor(Date.now() / 1000);
const status = changes => JSON.stringify({
  ts: nowSec(), online: true, mode: 'manual', emergency_stop: false,
  active_valve: 0, valve_remaining_s: 0, queue: [], batt_v: 12.65,
  lora_ok: true, sensor_fresh: true, fw: '2.6.2-uji', ...changes,
});
const sensor = changes => JSON.stringify({
  ts: nowSec(), soil_moisture: 39, soil_temp: null, air_temp: 22,
  air_hum: 72, rssi: -69, batt_v: 12.65, ...changes,
});
const rowCount = () => db.prepare('SELECT COUNT(*) AS n FROM sensor_readings').get().n;

test('menerima satu paket JSON firmware dan menyajikan hasilnya ke dashboard', async () => {
  for (const suffix of ['sensor', 'status', 'lwt']) assert.ok(SUBSCRIPTIONS.includes(topic(suffix)));

  await handleMessage(topic('status'), status({}));
  const sent = nowSec();
  const initial = rowCount();
  await handleMessage(topic('sensor'), sensor({ ts: sent }));

  assert.equal(rowCount(), initial + 1);
  const latest = await getLatestSensors();
  assert.equal(latest.soilMoisture, 39);
  assert.equal(latest.soilTemp, null);
  assert.equal(latest.airTemp, 22);
  assert.equal(latest.airHumidity, 72);
  assert.equal(latest.ph, null);
  assert.equal(latest.ec, null);
  assert.match(latest.receivedAt, /Z$/);
  assert.ok(Math.abs(Date.parse(latest.receivedAt) / 1000 - sent) < 5);
  assert.ok(sensorNotice.mock.callCount() > 0);
});

test('pesan rusak dan nilai tersimpan saat sensor LoRa sudah kedaluwarsa tidak menjadi bacaan baru', async () => {
  const initial = rowCount();
  await handleMessage(topic('sensor'), '{bukan json');
  await handleMessage(topic('status'), status({ sensor_fresh: false }));
  await handleMessage(topic('sensor'), sensor({ soil_moisture: 50 }));
  assert.equal(rowCount(), initial);
});

test('status aktif dan offline dilaporkan ke dashboard tanpa menggerakkan katup', async () => {
  await handleMessage(topic('status'), status({ active_valve: 2, valve_remaining_s: 27, queue: [1] }));
  const running = await getSystemStatus();
  assert.equal(running.online, true);
  assert.equal(running.mode, 'manual');
  assert.equal(running.active?.zone, 2);
  assert.equal(running.active?.durationSec, 27);
  assert.equal(running.batteryVolt, 12.65);
  assert.equal(running.wifiRssi, null); // RSSI paket adalah sinyal LoRa.
  assert.equal(running.controller?.loraOk, true);
  assert.equal(running.controller?.firmware, '2.6.2-uji');
  assert.deepEqual(running.controller?.queue, [1]);
  await handleMessage(topic('status'), status({}));
  assert.equal((await getSystemStatus()).active, null);
  await handleMessage(topic('lwt'), 'offline', true);
  await handleMessage(topic('status'), status({}), true);
  assert.equal((await getSystemStatus()).online, false);
  assert.ok(statusNotice.mock.callCount() > 0);
  assert.equal(sentCommands.length, 0);
});

test('Semua Jalur bergiliran, satu jalur boleh ditambahkan, Stop menghapus sisa antrean', async () => {
  await handleMessage(topic('status'), status({}));
  await startWatering(1, 0.5);
  assert.deepEqual(sentCommands.map(c => [c.type, c.valve, c.sec]), [['MANUAL_VALVE', 1, 30]]);
  await handleMessage(topic('status'), status({ active_valve: 1, valve_remaining_s: 29 }));
  await startWatering(1, 2, 1);
  assert.deepEqual((await getSystemStatus()).queue.map(q => q.zone), [2, 1]);
  await handleMessage(topic('status'), status({}));
  assert.equal(sentCommands[1].valve, 2);
  await stopWatering(1);
  assert.equal(sentCommands[2].type, 'STOP');
  await handleMessage(topic('status'), status({}));
  assert.deepEqual((await getSystemStatus()).queue, []);
  assert.equal(sentCommands.length, 3);
  await assert.rejects(startWatering(1, 1, 12), /V12/);
  rejectNext = true;
  await assert.rejects(startWatering(1, 1, 2), /menolak/);
  assert.deepEqual((await getSystemStatus()).queue, []);
});
