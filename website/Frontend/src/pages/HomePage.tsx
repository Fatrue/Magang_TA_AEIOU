import { useNavigate } from "react-router-dom";
import { Button } from "../components/Button";
import { Icon, type IconName } from "../components/Icon";
import { useIrrigation } from "../context/IrrigationContext";
import { ZONES, zoneLabel } from "../lib/zones";
import { airHumidityNote, airTempNote, formatRemaining, minutesAgo, modeLabel, moistureNote, num } from "../lib/format";

export function HomePage() {
  const { status, sensors, remainingSec, sensorStale } = useIrrigation();
  const navigate = useNavigate();
  const online = status.online;
  const active = status.active;
  const activeOnCard = online ? active : null;
  const watering = activeOnCard !== null;
  const age = minutesAgo(sensors.receivedAt);
  const hasReading = Date.parse(sensors.receivedAt) > 0;
  const queuedZones = status.controller?.queue ?? status.queue.map(q => q.zone);
  const zones = status.controller ? ZONES.slice(0, 2) : ZONES;
  const heroLabel = online ? "SISTEM ONLINE" : "SISTEM OFFLINE";
  const heroTitle = online && status.controller?.emergencyStop ? "Henti darurat" : activeOnCard ? zoneLabel(activeOnCard.zone) : online ? "Siap" : "Offline";
  const heroDetail = activeOnCard
    ? `${formatRemaining(remainingSec)} tersisa`
    : online ? "Tidak ada penyiraman aktif" : "Controller tidak terhubung";

  const sensorCards: { label: string; value: string; note: string; icon: IconName; tone: string }[] = [
    { label: "Kelembapan Tanah", value: num(sensors.soilMoisture, 0, "%"), note: moistureNote(sensors.soilMoisture), icon: "droplet", tone: "green" },
    { label: "Suhu Udara", value: num(sensors.airTemp, 0, "°C"), note: airTempNote(sensors.airTemp), icon: "sun", tone: "orange" },
    { label: "Kelembapan Udara", value: num(sensors.airHumidity, 0, "%"), note: airHumidityNote(sensors.airHumidity), icon: "humidity", tone: "blue" },
  ];

  return (
    <main className="page">
      {status.lastError && <div className="banner bad">Gangguan: {status.lastError}</div>}
      {sensorStale && <div className="banner warn">Menunggu pembacaan terbaru dari sensor.</div>}

      <div className={`hero-card ${online ? "" : "is-offline"}`}>
        <div className="hero-topline"><span><i /> {heroLabel}</span><Icon name="shield" size={20} /></div>
        <div className="hero-main">
          <div className="water-pulse"><Icon name="droplet" size={30} /></div>
          <div>
            <p className="eyebrow">{watering ? "Sedang menyiram" : "Status saat ini"}</p>
            <h2>{heroTitle}</h2>
            <p>{heroDetail}</p>
          </div>
        </div>
        {/* Hanya berubah saat status berubah, bukan tiap detik, supaya screen reader tidak membacakan hitung mundur terus-menerus. */}
        <p className="sr-only" aria-live="polite">{activeOnCard ? `Sedang menyiram ${zoneLabel(activeOnCard.zone)}` : `${heroLabel}. ${heroDetail}`}</p>
      </div>

      <div className="status-strip">
        <span>Mode <strong>{status.controller && !status.controller.firmware ? "—" : modeLabel(status.mode)}</strong></span>
        <span>Antrean <strong>{online ? queuedZones.length : "—"}</strong></span>
      </div>

      <section>
        <div className="section-heading"><div><span className="section-kicker">Kondisi kebun</span><h2>Ringkasan Sensor</h2></div><span className="updated">{hasReading ? age < 1 ? "Paket diterima baru saja" : `Paket diterima ${age} menit lalu` : "Belum ada data"}</span></div>
        <div className="sensor-grid">
          {sensorCards.map((sensor) => (
            // Saat data basi, angka DIGANTI "—". Banner saja tidak cukup: operator melihat kartu, bukan banner,
            // dan angka 42% yang sebenarnya dari dua jam lalu tidak terlihat berbeda dari angka yang baru.
            <article className={`sensor-card ${sensorStale ? "is-stale" : ""}`} key={sensor.label}>
              <span className={`sensor-icon ${sensor.tone}`}><Icon name={sensor.icon} /></span>
              <div>
                <p>{sensor.label}</p>
                <strong>{sensorStale ? "—" : sensor.value}</strong>
                <small>{sensorStale ? "Menunggu data terbaru" : sensor.note}</small>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section>
        <div className="section-heading"><div><span className="section-kicker">{zones.length === 2 ? "Pengujian 2 jalur" : "Kapasitas 13 jalur"}</span><h2>Status Zona</h2></div><div className="legend"><i className="active" /> Aktif <i className="waiting" /> Menunggu</div></div>
        <div className="zone-card">
          <div className="zone-grid">
            {zones.map((n) => {
              const st = activeOnCard?.zone === n ? "active" : online && queuedZones.includes(n) ? "waiting" : "idle";
              return <div className={`zone-tile ${st}`} key={n}><span>{zoneLabel(n)}</span><small>{!online ? "—" : st === "active" ? "Aktif" : st === "waiting" ? "Menunggu" : status.controller ? "Tidak aktif" : "Siap"}</small></div>;
            })}
          </div>
          <div className="zone-note"><Icon name="shield" size={17} /> Satu zona beroperasi dalam satu waktu untuk menjaga tekanan air.</div>
        </div>
      </section>

      <Button className="primary-button home-action" onClick={() => navigate("/kontrol")}><Icon name="control" /> {status.controller ? "Status Penyiraman" : "Kontrol Penyiraman"} <Icon name="chevron" size={20} /></Button>
    </main>
  );
}
