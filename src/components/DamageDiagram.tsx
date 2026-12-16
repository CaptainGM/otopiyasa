import { CarPanelMap } from "@/components/CarPanelMap";
import { Icon } from "@/components/Icon";
import {
  CAR_PANELS,
  fitSideLabels,
  PANEL_STATE_LABEL,
  PANEL_TONE,
  panelIdOf,
  panelStateOf,
  type PanelId,
  type PanelState,
} from "@/lib/car-panels";
import { parseDamageReport, damageLevelLabel, type DamageLevel } from "@/lib/damage-report";
import { damageRecordLabel, effectiveDamageParts, effectivePaintChange } from "@/lib/damage-effective";
import type { DescDamageRecord } from "@/types";

/** Seviye rozetinin rengi (özetin tamamı için; parçaların rengi PANEL_TONE). */
const LEVEL_TONE: Record<DamageLevel, string> = { original: "ok", light: "info", moderate: "warn", heavy: "bad", unknown: "mute" };

const COUNT_ROWS = [
  { key: "changed", state: "degisen", term: "Değişen", hint: "Parça sökülüp yenisi takılmış." },
  { key: "painted", state: "boyali", term: "Boyalı", hint: "Parçanın tamamı yeniden boyanmış." },
  { key: "localPainted", state: "lokal", term: "Lokal boyalı", hint: "Parçanın küçük bir bölümü boyanmış." },
] as const;

export function DamageDiagram({
  paintChange,
  damageFlag,
  damageParts = [],
  descDamage,
  sourceSite,
  description,
}: {
  paintChange?: string;
  damageFlag?: boolean;
  /** Hasar bayrağının anlamı kaynağa göre değişir (Arabam: ağır hasar; kurumsal: her tramer kaydı; üye: tramer ya da ağır hasar). */
  sourceSite?: string;
  
  damageParts?: { name: string; state: string }[] | null;
  /** Açıklamadan okunan özet: kaynak şeması boşsa ya da işaretlenmemişse gösterilen bilgi buradan gelir. */
  descDamage?: DescDamageRecord | null;
  /** İlan açıklaması: kaynağın parça şeması boşsa (eski kayıtlar) parça adları buradan okunur. */
  description?: string | null;
}) {
  const effective = effectivePaintChange({ paintChange, descDamage });
  // Açıklama kazandıysa kaynağın şeması boş ya da işaretlenmemiş ("tamamı orijinal") demektir: o şema gösterilmez, çelişki olmasın.
  // Kaynak şeması hiç işaretlenmemişse parça adları açıklamadan okunur (bkz. effectiveDamageParts).
  const partsView = effectiveDamageParts({ paintChange, descDamage, damageParts, description });
  const safeParts = partsView.parts;
  const partsFromDescription = partsView.fromDescription;
  const report = parseDamageReport(effective.paintChange);
  const hasDamageRecord = Boolean(damageFlag);
  const recordLabel = damageRecordLabel({ damageFlag, sourceSite });
  // Hasar kaydı bildirilmiş ama parça dökümü yazılmamışsa gri "bilgi yok" demek çelişkidir.
  const level: DamageLevel = report.unknown && hasDamageRecord ? "heavy" : report.level;

  const affectedParts = safeParts.filter(
    (p) => p.state === "Değişmiş" || p.state === "Boyanmış" || p.state === "Lokal Boyanmış"
  );
  // Eski kayıtlarda şema 13 parçanın yalnızca 6'sını taşıyor (okuyucu hatası, 5 Ara 2026'da düzeltildi; ilan yeniden
  // okununca tamamlanır): özet "4 boyalı" derken şemada 1 parça görünüyorsa eksik kısım açıkça yazılır.
  const missingParts = report.unknown || (effective.fromDescription && !partsFromDescription) ? 0 : Math.max(0, report.affected - affectedParts.length);

  // Yeri bilinen parçalar çizimde; bilinmeyenler (marşpiyel, direk…) çizimin altında yazıyla.
  const drawn = new Map<PanelId, { id: PanelId; name: string; state: PanelState }>();
  const undrawn: { name: string; state: PanelState }[] = [];
  for (const part of affectedParts) {
    const state = panelStateOf(part.state) ?? "boyali";
    const id = panelIdOf(part.name);
    if (id && !drawn.has(id)) drawn.set(id, { id, name: part.name, state });
    else if (!id) undrawn.push({ name: part.name, state });
  }
  const { labels: placed, viewTop, viewHeight } = fitSideLabels([...drawn.values()]);
  const labels = placed.map(({ item, side, y }) => ({ ...item, side, y }));
  // "Tamamı boyalı" beyanı her parçayı kapsar; tek tek etiketlenmez.
  const allPainted = !report.unknown && !report.allOriginal && report.affected === 0;
  const states: Partial<Record<PanelId, PanelState>> = allPainted
    ? Object.fromEntries(CAR_PANELS.filter((p) => !p.id.endsWith("_ayna")).map((p) => [p.id, "boyali"]))
    : Object.fromEntries([...drawn.values()].map((p) => [p.id, p.state]));
  const badge = report.unknown && hasDamageRecord ? recordLabel : damageLevelLabel(report.level);
  const counts = COUNT_ROWS.filter((row) => report[row.key] > 0);

  return (
    <div className="card p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 className="text-xl font-semibold">Hasar / boya durumu</h2>
        <span className="tone-pill" data-tone={LEVEL_TONE[level]}>{badge}</span>
      </div>

      <div className="mt-4 grid items-center gap-x-8 gap-y-5 md:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-soft)] px-2 py-3 sm:px-4">
          <CarPanelMap
            states={states}
            labels={labels}
            viewTop={viewTop}
            viewHeight={viewHeight}
            tint={report.allOriginal ? "#34d399" : undefined}
            ariaLabel={`Araç şeması: ${badge}${labels.length ? `. ${labels.map((l) => `${l.name} ${PANEL_STATE_LABEL[l.state].toLocaleLowerCase("tr-TR")}`).join(", ")}` : ""}`}
            className="max-w-[400px]"
          />
        </div>

        <div className="min-w-0 space-y-3">
          <p className="text-[15px] leading-relaxed text-[var(--text)]">
            {report.unknown && hasDamageRecord
              ? `Bu araçta ${recordLabel.toLocaleLowerCase("tr-TR")} bildirilmiş; parça bazlı boya ve değişen ayrıntısı işaretlenmemiş.`
              : report.summary}
          </p>

          {counts.length > 0 && (
            <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface-2)]">
              {counts.map((row) => (
                <li key={row.key} className="flex items-center gap-3 px-3.5 py-2.5">
                  <StateSwatch state={row.state} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-[var(--text)]">{row.term}</span>
                    <span className="block text-xs leading-snug text-[var(--muted)]">{row.hint}</span>
                  </span>
                  <span className="num text-xl font-semibold" style={{ color: `var(--part-${row.state})` }}>
                    {report[row.key]}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {undrawn.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label="Şemada yeri olmayan parçalar">
              {undrawn.map((part) => (
                <li key={part.name} className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-xs text-[var(--text)]">
                  <StateSwatch state={part.state} small />
                  {part.name}
                </li>
              ))}
            </ul>
          )}

          {damageFlag && (
            <p className="notice" data-tone="bad">
              <Icon name="warning" size={18} />
              <span>Bu araçta {recordLabel.toLocaleLowerCase("tr-TR")} bildirilmiş. Satın almadan önce ekspertiz yaptırman önerilir.</span>
            </p>
          )}

          {(effective.fromDescription || partsFromDescription) && (
            <p className="notice" data-tone="info">
              <Icon name="doc" size={18} />
              <span>
                {effective.fromDescription
                  ? "Kaynak sitedeki hasar şeması boş ya da işaretlenmemiş; bu bilgi satıcının ilan açıklamasından okundu."
                  : "Bu ilanın parça şeması kaynaktan okunmamış; parça adları satıcının ilan açıklamasından okundu."}
              </span>
            </p>
          )}

          <p className="text-xs leading-relaxed text-[var(--muted)]">
            Bilgi ilan sahibinin/kaynak sitenin beyanıdır.
            {partsFromDescription
              ? missingParts > 0
                ? ` Özetteki ${missingParts} işlemli parçanın yeri açıklamada yazmıyor; sayılar ilan özetinden.`
                : ""
              : effective.fromDescription
                ? " Parça bazlı yer bilgisi açıklamada olmadığı için yalnızca sayılar gösteriliyor."
                : missingParts > 0
                  ? ` Özetteki ${missingParts} işlemli parçanın şemadaki yeri kaynaktan okunamadı; sayılar ilan özetinden.`
                  : affectedParts.length === 0 &&
                    (safeParts.length > 0
                      ? ` Kaynak ${safeParts.length} parçayı tek tek kontrol edip işlem görmüş parça bildirmiyor.`
                      : " Bu ilan için parça bazlı ayrıntı kaynakta bulunmadığından yalnızca sayılar gösteriliyor.")}
          </p>
        </div>
      </div>
    </div>
  );
}

/** Durum örneği: şemadaki dolgunun aynısı (lokal boya taralı). */
function StateSwatch({ state, small = false }: { state: PanelState; small?: boolean }) {
  const color = state === "orijinal" ? "#6b7280" : PANEL_TONE[state];
  return (
    <span
      aria-hidden
      className={`shrink-0 rounded-[5px] border ${small ? "h-3 w-3" : "h-6 w-6"}`}
      style={{
        borderColor: color,
        background: state === "lokal" ? `repeating-linear-gradient(135deg, ${color} 0 2px, ${color}40 2px 5px)` : `linear-gradient(${color}, ${color}a8)`,
      }}
    />
  );
}
