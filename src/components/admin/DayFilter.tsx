"use client";

import { Seg } from "@/components/admin/ui";
import { getTurkeyDateStr, getTurkeyYesterdayStr } from "@/lib/utils";

/** Seçili gün: GG.AA.YYYY ya da "all". */
export type DayValue = string;

/** Bugün / Dün / Tümü düğmeleri ve tarih kutusu. `counts` verilirse düğmelerde o günün kayıt sayısı yazar. */
export function DayFilter({ value, onChange, dates, allLabel = "Tümü" }: { value: DayValue; onChange: (value: DayValue) => void; dates?: string[]; allLabel?: string }) {
  const today = getTurkeyDateStr();
  const yesterday = getTurkeyYesterdayStr();
  const count = (day: string) => dates?.filter((d) => d === day).length;
  return (
    <>
      <Seg
        label="Gün"
        value={value === "all" || value === today || value === yesterday ? value : null}
        onChange={onChange}
        options={[
          { value: today, label: "Bugün", count: count(today) },
          { value: yesterday, label: "Dün", count: count(yesterday) },
          { value: "all", label: allLabel, count: dates?.length },
        ]}
      />
      <DateInput value={value === "all" ? null : value} onChange={onChange} />
    </>
  );
}

/** Tarih kutusu: GG.AA.YYYY ile çalışır; boş seçim görünümü değiştirmez. */
export function DateInput({ value, onChange }: { value: string | null; onChange: (value: string) => void }) {
  const flip = (text: string, from: string, to: string) => text.split(from).reverse().join(to);
  return (
    <input
      type="date"
      aria-label="Gün seç"
      value={value ? flip(value, ".", "-") : ""}
      max={flip(getTurkeyDateStr(), ".", "-")}
      onChange={(event) => event.target.value && onChange(flip(event.target.value, "-", "."))}
      className="input !w-auto !rounded-[10px] !px-3 !py-1.5 !text-[13px]"
    />
  );
}
