import type { ChecklistAudience, ChecklistItem } from "@/lib/buyer-checklist";

/** Gruplar ekranda bu sırayla: önce satıcıya sorulacaklar, sonra ekspertiz, sonra alıcının kendi yapacağı sorgu. */
export const CHECKLIST_GROUPS: { who: ChecklistAudience; label: string; dot: string; title: string }[] = [
  { who: "satici", label: "Satıcıya sor", dot: "bg-amber-400", title: "text-amber-300" },
  { who: "eksper", label: "Eksperde kontrol ettir", dot: "bg-sky-400", title: "text-sky-300" },
  { who: "kendin", label: "Kendin kontrol et", dot: "bg-emerald-400", title: "text-emerald-300" },
];

/**
 * "Satıcıya / eksperde sorulacaklar" listesi (bkz. lib/buyer-checklist.ts). Maddeler ilandaki bilgilerden üretilir; her maddenin
 * altında onu tetikleyen bilgi yazar. Liste boşsa hiçbir şey çizilmez. Metinler kesilmez, dar ekranda satır kaydırılır.
 */
export function BuyerChecklistList({ items }: { items: ChecklistItem[] }) {
  return (
    <div className="space-y-4">
      {CHECKLIST_GROUPS.map((group) => {
        const rows = items.filter((item) => item.who === group.who);
        if (rows.length === 0) return null;
        return (
          <div key={group.who} className="space-y-2">
            <p className={`text-xs font-semibold uppercase tracking-wide ${group.title}`}>{group.label}</p>
            <ul className="space-y-2.5">
              {rows.map((item) => (
                <li key={item.id} className="flex gap-2.5">
                  <span aria-hidden className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${group.dot}`} />
                  <div className="min-w-0">
                    <p className="text-sm leading-relaxed text-slate-100">{item.text}</p>
                    <p className="mt-0.5 text-xs text-slate-400">{item.why}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

export function BuyerChecklistCard({ items }: { items: ChecklistItem[] }) {
  if (items.length === 0) return null;
  return (
    <div className="card space-y-4 p-5">
      <div>
        <h2 className="text-xl font-semibold">Satıcıya ve eksperde sorulacaklar</h2>
        <p className="mt-1 text-xs text-slate-400">İlandaki bilgilere göre seçildi; her maddenin altında nedeni yazıyor.</p>
      </div>
      <BuyerChecklistList items={items} />
    </div>
  );
}
