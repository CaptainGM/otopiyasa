/**
 * Yeni sunucu örneği kullanıcı trafiğine hazır mı (Render sağlık denetimi: Settings → Health Checks → `/api/ready`).
 *
 * Render sıfır kesintili yayında eski örneği, yenisi sağlık denetimini geçene kadar çalıştırmaya devam eder. Denetim yolu
 * verilmemişse denetim yalnızca "port açık mı" (TCP) sorusudur: Next portu açar açmaz trafik yeni örneğe geçiyor, ilk
 * kullanıcılar boş bellek önbelleğini, ilk veritabanı bağlantısını ve ısıtmayı bekliyordu. Bu uç ısıtma bitene kadar 503
 * döner; Render trafiği o zamana kadar eski örnekte tutar.
 *
 * Kurallar:
 * - Hazır olunca bir daha 503 dönülmez: trafik alan örnek 15 sn denetimi geçemezse trafikten çıkarılır, 60 sn geçemezse
 *   yeniden başlatılır (Render belgesi, "Running service").
 * - Isıtma takılsa da süreç başlangıcından READY_CAP_SEC sonra hazır sayılır: yeni örnek hiç açılmazsa yayın 15 dk sonra
 *   iptal olur, yayın dışı yeniden başlatmada 60 sn kuralına takılmasın diye sınır bunun altında.
 * - Durum globalThis'te: instrumentation ile route paketleri ayrı modül kopyaları yükleyebiliyor.
 */
export const READY_CAP_SEC = 45;

interface ReadyState {
  ready: boolean;
  reason?: string;
  /** Hazır olduğu andaki süreç yaşı (sn). */
  atSec?: number;
}

declare global {
  var __otopiyasa_ready: ReadyState | undefined;
}

function state(): ReadyState {
  if (!globalThis.__otopiyasa_ready) globalThis.__otopiyasa_ready = { ready: false };
  return globalThis.__otopiyasa_ready;
}

export function markReady(reason: string): void {
  const s = state();
  if (s.ready) return;
  s.ready = true;
  s.reason = reason;
  s.atSec = Math.round(process.uptime());
}

export function readiness(uptimeSec = process.uptime()): { ready: boolean; reason?: string; atSec?: number; uptimeSec: number } {
  const s = state();
  if (!s.ready && uptimeSec >= READY_CAP_SEC) markReady("sure-siniri");
  return { ready: s.ready, reason: s.reason, atSec: s.atSec, uptimeSec: Math.round(uptimeSec) };
}

/** Testler için: durumu sıfırla. */
export function resetReadinessForTest(): void {
  globalThis.__otopiyasa_ready = undefined;
}
