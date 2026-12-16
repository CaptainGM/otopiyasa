/** Yönetim panelinin iskeleti: solda menü, sağda sayaçlar ve kartlar (bkz. AdminShell). */
export default function AdminLoading() {
  const block = "rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)]";
  return (
    <div className="animate-pulse lg:grid lg:grid-cols-[216px_minmax(0,1fr)] lg:gap-8" aria-label="Yükleniyor">
      <div className="hidden space-y-3 lg:block">
        {[70, 88, 64, 92, 76, 84, 68, 90].map((width, index) => (
          <div key={index} className="h-8 rounded-[10px] bg-[var(--surface-2)]" style={{ width: `${width}%` }} />
        ))}
      </div>
      <div className="space-y-5">
        <div className="h-8 w-48 rounded-[10px] bg-[var(--surface-2)]" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className={`${block} h-28`} />
          ))}
        </div>
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className={`${block} h-[460px]`} />
          <div className={`${block} h-[460px]`} />
        </div>
      </div>
    </div>
  );
}
