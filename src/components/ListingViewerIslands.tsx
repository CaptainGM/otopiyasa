"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useViewer } from "@/components/useViewer";
import { Icon } from "@/components/Icon";
import { FavoriteButton } from "@/components/FavoriteButton";
import { ReportListingButton } from "@/components/ReportListingButton";
import { OfferBox } from "@/components/OfferBox";
import { QuestionsSection } from "@/components/QuestionsSection";
import { PriceScaleCard } from "@/components/PriceScaleCard";
import type { PriceScale } from "@/lib/price-scale";

/**
 * İLAN SAYFASININ KİŞİYE ÖZEL PARÇALARI
 *
 * İlan sayfası herkes için aynı HTML olarak önbellekte durur (Vercel'de her ziyaret sunucuda yeniden
 * çizildiği için CPU/aktarım limiti bitiyordu). Giriş yapmış kişiye, ilan sahibine ve yöneticiye göre
 * değişen küçük parçalar burada, sayfa açıldıktan sonra tarayıcıda belirlenir.
 */

type OwnerInfo = { isOwner: boolean; offerCount: number; contactPhone?: string };

const ownerInfoCache = new Map<string, Promise<OwnerInfo>>();

/** Üye ilanında ziyaretçi ilanın sahibi mi? Yalnızca girişliyse ve üye ilanıysa sorulur. */
function useOwnerInfo(carId: string, enabled: boolean): OwnerInfo | null {
  const { viewer, ready } = useViewer();
  const [info, setInfo] = useState<OwnerInfo | null>(null);
  useEffect(() => {
    if (!ready) return;
    if (!enabled || !viewer) {
      setInfo({ isOwner: false, offerCount: 0 });
      return;
    }
    let active = true;
    if (!ownerInfoCache.has(carId)) {
      ownerInfoCache.set(
        carId,
        fetch(`/api/cars/${carId}/viewer`, { credentials: "same-origin", cache: "no-store" })
          .then((r) => (r.ok ? r.json() : { isOwner: false, offerCount: 0 }))
          .catch(() => ({ isOwner: false, offerCount: 0 }))
      );
    }
    void ownerInfoCache.get(carId)!.then((value) => active && setInfo(value));
    return () => {
      active = false;
    };
  }, [carId, enabled, ready, viewer]);
  return info;
}

export function FavoriteOrLogin({ carId, price }: { carId: string; price?: number }) {
  const { viewer, ready } = useViewer();
  if (ready && viewer) return <FavoriteButton carId={carId} price={price} />;
  return (
    <Link href={`/login?next=/cars/${carId}`} className="btn btn-secondary">
      <Icon name="heart" size={16} />
      Favori için giriş yap
    </Link>
  );
}

export function ViewerReportButton({ carId }: { carId: string }) {
  const { viewer } = useViewer();
  return <ReportListingButton carId={carId} loggedIn={!!viewer} />;
}

export function SellerPhoneNote({ carId }: { carId: string }) {
  const info = useOwnerInfo(carId, true);
  if (info?.isOwner && info.contactPhone) {
    return (
      <a href={`tel:${info.contactPhone.replace(/\s/g, "")}`} className="text-lg font-black text-[var(--text)] hover:text-amber-300">
        {info.contactPhone}
        <span className="ml-2 align-middle text-xs font-normal text-slate-400">(yalnızca sen görüyorsun)</span>
      </a>
    );
  }
  return (
    <p className="text-sm text-slate-300">
      Telefon numarası gizli. Teklifin <strong>kabul edilirse</strong> satıcının numarasını sohbette görebilirsin.
    </p>
  );
}

export function ViewerOfferBox({ carId, listingPrice, minOffer }: { carId: string; listingPrice: number; minOffer: number }) {
  const { viewer, ready } = useViewer();
  const info = useOwnerInfo(carId, true);
  if (!ready || !info) return null;
  return (
    <OfferBox
      carId={carId}
      listingPrice={listingPrice}
      minOffer={minOffer}
      isOwner={info.isOwner}
      loggedIn={!!viewer}
      offerCount={info.offerCount}
    />
  );
}

export function ViewerQuestions({ carId }: { carId: string }) {
  const { viewer, ready } = useViewer();
  const info = useOwnerInfo(carId, true);
  if (!ready || !info) return null;
  return <QuestionsSection carId={carId} isOwner={info.isOwner} loggedIn={!!viewer} />;
}

/**
 * Görüntülenme sayacı: sayfa önbellekten geldiği için sunucuda artırılamaz; tarayıcı bir kez bildirir.
 * JavaScript çalıştırmayan botlar sayılmaz (eskiden her bot ziyareti sayacı artırıyordu).
 */
export function ViewCounter({ carId }: { carId: string }) {
  useEffect(() => {
    const key = `op_viewed_${carId}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, "1");
    } catch {
      // yoksay
    }
    void fetch(`/api/cars/${carId}/view`, { method: "POST", keepalive: true }).catch(() => {});
  }, [carId]);
  return null;
}

/**
 * Herkese açık olmayan ilan (arşivde, satıldı, onay bekliyor, reddedildi): ortak sayfada içerik gösterilmez.
 * Giriş yapmış kişi önizleme sayfasına yönlendirilir; orada sunucu sahibi/yönetici mi diye bakar.
 */
export function RestrictedListingGate({ carId }: { carId: string }) {
  const { viewer, ready } = useViewer();
  const router = useRouter();
  useEffect(() => {
    if (ready && viewer) router.replace(`/cars/${carId}/onizleme`);
  }, [carId, ready, router, viewer]);
  if (!ready || viewer) {
    return <p className="py-16 text-center text-slate-400">Yükleniyor…</p>;
  }
  return (
    <div className="card mx-auto my-10 max-w-lg p-8 text-center">
      <h1 className="text-xl font-bold">Bu ilan şu an yayında değil</h1>
      <p className="mt-2 text-sm text-slate-400">İlan kaldırılmış, satılmış ya da henüz onaylanmamış olabilir.</p>
      <Link href="/" className="btn btn-primary mt-5 inline-block">
        İlanlara dön
      </Link>
    </div>
  );
}

/**
 * Fiyat skalası kartı yalnızca yöneticiye gösterilir. İlan sayfasını dinamik çerez kontrolünden
 * kurtarıp tam statik/ISR önbelleğe alınabilmesi için istemci adası olarak çizilir.
 */
/**
 * Yönetici: ilanı arşive al (sol üstte, "Keşfet"in yanında). Yalnızca yöneticide görünür; sunucu da requireAdmin ile
 * denetler. Yanlışlıkla arşivlenen ilan aynı yerden geri alınabilir (yalnızca elle arşivlenenler; kaynakta kalkan ilanı
 * geri açmak bekçinin işi).
 */
type AdminAction = "archive" | "restore" | "verify";
type AdminNote = { tone: "ok" | "warn" | "error"; text: string };

const NOTE_TONE: Record<AdminNote["tone"], string> = {
  ok: "border-emerald-400/30 bg-emerald-500/10 text-emerald-200",
  warn: "border-amber-400/30 bg-amber-500/10 text-amber-100",
  error: "border-rose-400/40 bg-rose-500/10 text-rose-200",
};

/**
 * YÖNETİCİ İLAN PANELİ: yalnızca yönetici görür (sayfa herkes için aynı önbellekte, karar tarayıcıda verilir).
 * Geniş ekranda (≥1960 px) içerik sütununun solundaki boşlukta sayfayla birlikte kayan büyük bir panel; daha dar
 * ekranda sayfanın üstünde tam genişlikte bir kart. Onay tarayıcının küçük penceresiyle değil panelin içinde sorulur.
 */
export function AdminListingPanel({
  carId,
  status,
  manualArchive,
  canVerify,
}: {
  carId: string;
  status: string;
  manualArchive: boolean;
  /** Kaynak bağlantısı olan çekilmiş ilanlarda "Kaynakta kontrol et" gösterilir. */
  canVerify: boolean;
}) {
  const { viewer } = useViewer();
  const router = useRouter();
  const [state, setState] = useState<{ status: string; manual: boolean }>({ status, manual: manualArchive });
  const [confirm, setConfirm] = useState<"archive" | "restore" | null>(null);
  const [busy, setBusy] = useState<AdminAction | null>(null);
  const [note, setNote] = useState<AdminNote | null>(null);
  const [waited, setWaited] = useState(0);
  if (viewer?.role !== "admin") return null;

  /**
   * Arabam isteği evdeki bekçiye kuyruklanır (sunucu yurtdışında, Arabam'ı açamıyor); cevap 1,5 sn'de bir sorulur.
   * Bekçi açıksa sonuç genelde 5-10 sn'de gelir.
   */
  async function waitForWatcher(requestId: string, waitMs: number) {
    const started = Date.now();
    while (Date.now() - started < waitMs) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      setWaited(Math.round((Date.now() - started) / 1000));
      const res = await fetch(`/api/admin/listings/verify?requestId=${encodeURIComponent(requestId)}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Kontrol durumu okunamadı.");
      if (data.done) return data;
    }
    return {
      status: "timeout",
      reason: "Evdeki doğrulayıcı 90 sn içinde cevap vermedi (meşgul ya da kapanıyor olabilir). İstek kuyrukta kaldı; sonuç gelince ilana işlenir.",
    };
  }

  async function run(action: AdminAction) {
    setBusy(action);
    setNote(null);
    setWaited(0);
    try {
      const res = await fetch("/api/admin/listings/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ carId, action }),
      });
      let data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) throw new Error(data.error || data.message || "İşlem yapılamadı.");
      if (action === "verify" && data.queued) data = await waitForWatcher(data.requestId, data.waitMs || 90_000);
      if (action === "archive") {
        setState({ status: "removed", manual: true });
        setNote({ tone: "ok", text: "İlan arşive alındı. Keşfet'te, aramalarda ve radarda artık görünmez." });
      } else if (action === "restore") {
        setState({ status: "active", manual: false });
        setNote({ tone: "ok", text: "İlan yeniden yayında." });
      } else if (data.status === "active") {
        setNote({ tone: "ok", text: data.updated ? "Kaynakta yayında; fiyat/bilgi değişmişti, ilan güncellendi." : "Kaynakta yayında; ilan doğrulandı." });
      } else if (data.archived) {
        setState({ status: "removed", manual: false });
        setNote({ tone: "warn", text: `Kaynakta kaldırılmış, ilan arşive alındı. ${data.reason || ""}`.trim() });
      } else if (data.held) {
        setNote({ tone: "warn", text: "Kaynak sayfası yönlendirme döngüsüne giriyor (ilan kalkmış olabilir). Tek seferde arşivlenmedi; bir sonraki kontrolde de aynıysa arşivlenecek." });
      } else if (data.status === "unavailable" || data.status === "inventory" || data.status === "timeout") {
        setNote({ tone: "warn", text: data.reason });
      } else {
        setNote({ tone: "warn", text: `Kaynak kontrol edilemedi, ilan olduğu gibi bırakıldı. ${data.reason || ""}`.trim() });
      }
      setConfirm(null);
      // "Yayında" sonucu da sayfayı değiştirir (son kontrol tarihi); sunucu önbelleği bu sonuçta da yeniliyor.
      if (action !== "verify" || data.status === "active" || data.archived || data.updated) router.refresh();
    } catch (e) {
      setNote({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const panel = (layout: "rail" | "card") => (
    <AdminPanelBody
      layout={layout}
      state={state}
      confirm={confirm}
      busy={busy}
      note={note}
      waited={waited}
      canVerify={canVerify}
      onAsk={(action) => {
        setNote(null);
        setConfirm(action);
      }}
      onCancel={() => setConfirm(null)}
      onRun={run}
    />
  );

  return (
    <>
      <div
        className="pointer-events-none absolute inset-y-0 right-full mr-4 hidden min-[1960px]:block"
        style={{ width: "clamp(220px, calc((100vw - 1440px) / 2 - 44px), 300px)" }}
      >
        <aside className="pointer-events-auto sticky top-[140px]" aria-label="Yönetici ilan işlemleri">
          {panel("rail")}
        </aside>
      </div>
      <section className="min-[1960px]:hidden" aria-label="Yönetici ilan işlemleri">
        {panel("card")}
      </section>
    </>
  );
}

function AdminPanelBody({
  layout,
  state,
  confirm,
  busy,
  note,
  waited,
  canVerify,
  onAsk,
  onCancel,
  onRun,
}: {
  layout: "rail" | "card";
  state: { status: string; manual: boolean };
  confirm: "archive" | "restore" | null;
  busy: AdminAction | null;
  note: AdminNote | null;
  /** Bekçinin cevabı beklenirken geçen saniye. */
  waited: number;
  canVerify: boolean;
  onAsk: (action: "archive" | "restore") => void;
  onCancel: () => void;
  onRun: (action: AdminAction) => void;
}) {
  const rail = layout === "rail";
  const active = state.status === "active";
  const statusLabel = active ? "Yayında" : state.manual ? "Arşivde (yönetici kaldırdı)" : "Arşivde (kaynakta kalktı)";
  const wide = rail ? "w-full px-3" : "w-full px-5 sm:w-auto";
  const primary = `${wide} inline-flex items-center justify-center gap-2.5 rounded-xl py-3 text-[15px] font-bold leading-tight text-white shadow-lg transition disabled:opacity-60`;
  const secondary = `${wide} inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] py-3 text-sm font-semibold leading-tight text-slate-100 transition hover:bg-white/10 disabled:opacity-60`;
  const confirmButton = rail ? "w-full justify-center px-3" : "px-4";

  return (
    <div
      className={`rounded-2xl border border-rose-500/35 bg-gradient-to-b from-rose-950/60 via-slate-900/95 to-slate-900/90 shadow-xl shadow-black/30 backdrop-blur-md ${
        rail ? "p-4" : "p-4 sm:p-5"
      }`}
    >
      <div className={rail ? "space-y-4" : "flex flex-col gap-4 md:flex-row md:items-center md:justify-between"}>
        <div className={rail ? "flex flex-col items-start gap-3" : "flex items-center gap-3.5"}>
          <div
            className={`flex shrink-0 items-center justify-center rounded-2xl border border-rose-400/40 bg-rose-500/20 text-rose-200 shadow-inner ${
              rail ? "h-16 w-16" : "h-14 w-14"
            }`}
          >
            <Icon name="shield" size={rail ? 34 : 30} strokeWidth={1.7} />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-rose-300">Yönetici</p>
            <p className="text-lg font-bold leading-snug text-white">İlan işlemleri</p>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-300">
              <span className={`h-2 w-2 shrink-0 rounded-full ${active ? "bg-emerald-400" : "bg-rose-400"}`} />
              {statusLabel}
            </p>
          </div>
        </div>

        {!confirm && (active || state.manual || canVerify) && (
          <div className={rail ? "space-y-2" : "flex flex-col gap-2 sm:flex-row sm:flex-wrap md:justify-end"}>
            {active && (
              <button
                type="button"
                onClick={() => onAsk("archive")}
                disabled={busy !== null}
                className={`${primary} bg-rose-600 shadow-rose-950/50 hover:bg-rose-500`}
              >
                <Icon name="archive" size={20} strokeWidth={1.9} />
                İlanı arşive al
              </button>
            )}
            {!active && state.manual && (
              <button
                type="button"
                onClick={() => onAsk("restore")}
                disabled={busy !== null}
                className={`${primary} bg-emerald-600 shadow-emerald-950/50 hover:bg-emerald-500`}
              >
                <Icon name="arrowLeft" size={20} strokeWidth={1.9} />
                Arşivden geri al
              </button>
            )}
            {active && canVerify && (
              <button type="button" onClick={() => onRun("verify")} disabled={busy !== null} className={secondary}>
                <Icon name="refresh" size={18} className={busy === "verify" ? "animate-spin" : undefined} />
                {busy === "verify" ? (waited > 0 ? `Kontrol ediliyor… ${waited} sn` : "Kontrol ediliyor…") : "Kaynakta kontrol et"}
              </button>
            )}
          </div>
        )}
      </div>

      {confirm && (
        <div className="mt-4 rounded-xl border border-rose-400/40 bg-rose-500/10 p-3.5">
          <p className="text-sm font-bold text-rose-50">
            {confirm === "archive" ? "Bu ilan arşive alınsın mı?" : "İlan yeniden yayına alınsın mı?"}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-rose-100/80">
            {confirm === "archive"
              ? "Keşfet'ten, aramalardan ve radardan kalkar. Sayfası arşiv kaydı olarak açık kalır, buradan geri alınabilir."
              : "İlan Keşfet'te ve aramalarda yeniden görünür."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onRun(confirm)}
              disabled={busy !== null}
              className={`${confirmButton} inline-flex items-center gap-2 rounded-lg py-2 text-sm font-bold text-white transition disabled:opacity-60 ${
                confirm === "archive" ? "bg-rose-600 hover:bg-rose-500" : "bg-emerald-600 hover:bg-emerald-500"
              }`}
            >
              <Icon name={confirm === "archive" ? "archive" : "check"} size={16} strokeWidth={1.9} />
              {busy ? "İşleniyor…" : confirm === "archive" ? "Evet, arşive al" : "Evet, yayına al"}
            </button>
            <button
              type="button"
              onClick={onCancel}
              disabled={busy !== null}
              className={`${confirmButton} inline-flex rounded-lg border border-white/15 py-2 text-sm font-semibold text-slate-200 transition hover:bg-white/5 disabled:opacity-60`}
            >
              Vazgeç
            </button>
          </div>
        </div>
      )}

      {note && (
        <p role="status" className={`mt-3 rounded-lg border px-3 py-2 text-xs leading-relaxed ${NOTE_TONE[note.tone]}`}>
          {note.text}
        </p>
      )}

      {rail && (
        <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
          Bu paneli yalnızca yöneticiler görür. İşlemler denetim kaydına yazılır.
        </p>
      )}
    </div>
  );
}

export function AdminPriceScaleIsland({ scale }: { scale: PriceScale | null }) {
  const { viewer } = useViewer();
  if (viewer?.role !== "admin" || !scale) return null;
  return <PriceScaleCard scale={scale} />;
}
