"use client";

import type { PartState } from "@/lib/car-parts-layout";
import {
  DAMAGE_TYPE_LABELS,
  hedgedPartName,
  isDiagramPart,
  PHOTO_FINDING_MIN_CONFIDENCE,
  sideListLabel,
  type CarSide,
  type PhotoFinding,
  type UnmarkedPhotoFinding,
} from "@/lib/photo-damage";

const SEVERITY_LABELS: Record<PhotoFinding["severity"], string> = { hafif: "hafif", orta: "orta", agir: "ağır" };
const STATE_LABELS: Record<Exclude<PartState, "orijinal">, string> = { lokal: "Lokal boyalı", boyali: "Boyalı", degisen: "Değişen" };

/** Şüphe sayılan en düşük güven: altı hiç gösterilmez. */
const SUSPECT_MIN = 0.3;

function FindingLine({ f }: { f: PhotoFinding }) {
  return (
    <li className="leading-relaxed">
      <span className="font-semibold text-slate-100">{hedgedPartName(f.part)}</span>
      {": "}
      {DAMAGE_TYPE_LABELS[f.type]} ({SEVERITY_LABELS[f.severity]}) · güven %{Math.round(f.confidence * 100)}
      {f.photo ? ` · fotoğraf ${f.photo}` : ""}
      {f.note && <span className="block text-xs text-slate-400">{f.note}</span>}
      {!isDiagramPart(f.part) && <span className="block text-xs text-slate-500">Bu parça şemada yok, tahmine girmez; onarım masrafını pazarlıkta düşün.</span>}
    </li>
  );
}

/** Fotoğraf analizinin parça bazında sonucu: kusurlar, emin olunmayan şüpheler ve fotoğrafta görünmeyen yönler. */
export function PhotoDamageFindings({ findings, unseen }: { findings: PhotoFinding[]; unseen: CarSide[] }) {
  const sure = findings.filter((f) => f.confidence >= PHOTO_FINDING_MIN_CONFIDENCE);
  const suspects = findings.filter((f) => f.confidence >= SUSPECT_MIN && f.confidence < PHOTO_FINDING_MIN_CONFIDENCE);
  return (
    <div className="space-y-2 rounded-lg border border-white/10 bg-slate-900/60 px-3 py-2 text-sm text-slate-300">
      <p className="font-semibold text-slate-100">Kaporta incelemesi</p>
      {sure.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5">
          {sure.map((f) => (
            <FindingLine key={`${f.part}:${f.type}`} f={f} />
          ))}
        </ul>
      ) : (
        <p>Fotoğraflarda belirgin bir çizik, göçük ya da kırık görülmedi.</p>
      )}
      {suspects.length > 0 && (
        <details className="text-xs text-slate-400">
          <summary className="cursor-pointer select-none font-semibold text-slate-300">Emin olunmayan {suspects.length} şüphe (dokun)</summary>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {suspects.map((f) => (
              <FindingLine key={`${f.part}:${f.type}`} f={f} />
            ))}
          </ul>
        </details>
      )}
      {unseen.length > 0 && (
        <p className="text-xs text-slate-400">
          Fotoğraflarda aracın {sideListLabel(unseen)} {unseen.length > 1 ? "tarafları" : "tarafı"} görünmüyor; oralar için yorum yapılamadı.
        </p>
      )}
      <p className="text-xs text-slate-500">
        Yapay zeka genel fotoğrafta küçük çizik ve göçükleri çoğu zaman göremez (hasarlı yerin yakın çekimi çok daha iyi sonuç verir) ve
        sağ/sol tarafı karıştırabilir; ekspertizin yerini tutmaz.
      </p>
    </div>
  );
}

/**
 * Şemada orijinal duran ama fotoğrafta kusur görünen parçalar. Onarılmamış çizik ya da göçüğün fiyat modelinde ayrı sınıfı yok: en
 * yakın fiyat sınıfı önerilir, işaretlemeyi kullanıcı yapar (bkz. lib/photo-damage.ts). Yapay zeka sağ/sol ayrımında yanılabildiği
 * için iki taraf da düğme olarak sunulur; gördüğü taraf önde.
 */
export function PhotoDamageWarnings({
  warnings,
  onMark,
  onDismiss,
}: {
  warnings: UnmarkedPhotoFinding[];
  onMark: (part: string, state: Exclude<PartState, "orijinal">) => void;
  onDismiss: (key: string) => void;
}) {
  if (warnings.length === 0) return null;
  return (
    <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-100" role="status">
      <p className="font-semibold text-amber-200">Fotoğrafta görünen hasar şemada işaretli değil</p>
      <ul className="space-y-3">
        {warnings.map((w) => {
          const aiSide = w.options.find((o) => o.ai && o.id !== w.key);
          return (
            <li key={w.key} className="space-y-1.5">
              <p className="leading-relaxed">
                <strong>{w.name}</strong>: {[...new Set(w.findings.map((f) => DAMAGE_TYPE_LABELS[f.type]))].join(", ")} görünüyor (güven %
                {Math.round(Math.max(...w.findings.map((f) => f.confidence)) * 100)}
                {w.findings[0]?.photo ? `, fotoğraf ${w.findings[0].photo}` : ""}).
                {w.options.length > 1 &&
                  (aiSide
                    ? ` Yapay zekaya göre ${aiSide.name.toLocaleLowerCase("tr")}; taraf yanlış olabilir, fotoğrafa bakıp doğru tarafı seç.`
                    : " Taraf anlaşılamadı; fotoğrafa bakıp doğru tarafı seç.")}
              </p>
              <div className="flex flex-wrap gap-2">
                {w.suggested &&
                  w.options.map((o, i) => (
                    <button
                      key={o.id}
                      type="button"
                      className={`btn ${i === 0 && o.ai ? "btn-secondary" : "btn-ghost border border-amber-500/30"} !px-3 !py-1.5 !text-xs`}
                      onClick={() => onMark(o.id, w.suggested!)}
                    >
                      {w.options.length > 1 ? `${o.name}: ` : ""}
                      {STATE_LABELS[w.suggested!]} işaretle
                    </button>
                  ))}
                <button type="button" className="rounded-lg px-2 py-1.5 text-xs text-amber-200/80 underline underline-offset-2" onClick={() => onDismiss(w.key)}>
                  Yok say
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-xs leading-relaxed text-amber-200/70">
        Onarılmamış çizik ve göçüğün fiyat modelinde ayrı bir sınıfı yok; onarımı çoğunlukla lokal boya gerektirdiği için en yakın fiyat
        sınıfı önerilir (boya farkında boyalı). Doğru değilse şemadan değiştir; kırıkta öneri verilmez.
      </p>
    </div>
  );
}
