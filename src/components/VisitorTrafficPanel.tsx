"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/admin/Modal";
import { Empty, Figures, fmt, Kpi, openRow, Panel, Pill, SearchBox, Seg, Skeleton, trDateTime } from "@/components/admin/ui";
import { useVisibleInterval } from "@/components/useVisibleInterval";
import { formatRelativeTr } from "@/lib/utils";

interface CountryStat {
  country: string;
  countryName: string;
  flag: string;
  flagUrl: string;
  count: number;
  uniqueIps: number;
  percentage: number;
}

interface VisitorRow {
  _id: string;
  ip: string;
  country: string;
  countryName: string;
  flag: string;
  flagUrl?: string;
  city: string;
  path: string;
  device: "desktop" | "mobile" | "tablet" | "bot" | "other";
  browser: string;
  os: string;
  referrer?: string;
  isRegistered?: boolean;
  userEmail?: string;
  userName?: string;
  isBot?: boolean;
  botName?: string;
  createdAt: string;
}

interface TrafficData {
  totalVisits: number;
  uniqueIps: number;
  onlineCount: number;
  countryCount: number;
  userBreakdown?: {
    registered: number;
    guest: number;
    bot: number;
  };
  countries: CountryStat[];
  deviceMap: Record<string, number>;
  topPages: Array<{ path: string; count: number }>;
  recentVisitors: VisitorRow[];
  updatedAt: string;
}

interface IpDetail {
  visits: VisitorRow[];
  firstSeen?: string;
  lastSeen?: string;
  totalActions?: number;
}

type Range = "24h" | "7d" | "30d";
type Who = "all" | "users" | "guests" | "bots" | "foreign";

const RANGE_NOTE: Record<Range, string> = { "24h": "Son 24 saat", "7d": "Son 7 gün", "30d": "Son 30 gün" };
const DEVICE: Record<string, string> = { desktop: "Bilgisayar", mobile: "Telefon", tablet: "Tablet", bot: "Bot", other: "Diğer" };

const isBot = (v: VisitorRow) => !!v.isBot || v.device === "bot";
const WHO: Record<Who, (v: VisitorRow) => boolean> = {
  all: () => true,
  users: (v) => !!v.isRegistered,
  guests: (v) => !v.isRegistered && !isBot(v),
  foreign: (v) => v.country !== "TR",
  bots: isBot,
};
const pageName = (path: string) => (path === "/" ? "Ana sayfa" : path);
const percentOf = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 100) : 0);

/** Site trafiği: toplamlar, ülkeler, sayfalar ve son ziyaretler (satıra dokununca o adresin gezintisi). */
export function VisitorTrafficPanel() {
  const [range, setRange] = useState<Range>("24h");
  const [data, setData] = useState<TrafficData | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [who, setWho] = useState<Who>("all");
  const [openIp, setOpenIp] = useState<string | null>(null);

  const load = useCallback(
    async (spinner = false) => {
      if (spinner) setLoading(true);
      try {
        const res = await fetch(`/api/admin/traffic?range=${range}`, { cache: "no-store" });
        if (res.ok) setData(await res.json());
      } catch {
        // Bir sonraki yenilemede yeniden denenir.
      } finally {
        setLoading(false);
      }
    },
    [range]
  );
  useEffect(() => {
    void load(true);
  }, [load]);
  useVisibleInterval(() => void load(), 15_000);

  const recent = useMemo(() => data?.recentVisitors ?? [], [data?.recentVisitors]);
  const visitors = useMemo(() => {
    const q = query.toLowerCase().trim();
    return recent.filter(
      (v) => WHO[who](v) && (!q || [v.ip, v.countryName, v.country, v.city, v.path, v.browser, v.os, v.userEmail, v.userName, v.botName].some((text) => text?.toLowerCase().includes(q)))
    );
  }, [recent, query, who]);

  const breakdown = data?.userBreakdown;
  const devices = data?.deviceMap ?? {};
  const deviceTotal = ["mobile", "desktop", "tablet", "bot"].reduce((n, key) => n + (devices[key] || 0), 0);
  const maxPage = Math.max(1, ...(data?.topPages ?? []).map((p) => p.count));
  const value = (n?: number) => (n === undefined ? "—" : fmt(n));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Seg
          label="Dönem"
          value={range}
          onChange={setRange}
          options={[
            { value: "24h", label: "24 saat" },
            { value: "7d", label: "7 gün" },
            { value: "30d", label: "30 gün" },
          ]}
        />
        <div className="flex items-center gap-3">
          <Pill tone="ok" live dot>
            {fmt(data?.onlineCount ?? 0)} kişi sitede
          </Pill>
          <button type="button" onClick={() => load(true)} disabled={loading} className="btn btn-secondary btn-sm" title="15 saniyede bir kendiliğinden yenilenir">
            <Icon name="refresh" size={15} className={loading ? "animate-spin" : ""} />
            Yenile
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Sayfa isteği" value={value(data?.totalVisits)} note={RANGE_NOTE[range]} />
        <Kpi label="Tekil ziyaretçi" value={value(data?.uniqueIps)} note={data && `${fmt(data.countryCount)} ülkeden farklı adres`} />
        <Kpi
          label="Üye istekleri"
          value={value(breakdown?.registered)}
          note={breakdown && `Misafir ${fmt(breakdown.guest)}, bot ${fmt(breakdown.bot)}; insan trafiğinin %${percentOf(breakdown.registered, breakdown.registered + breakdown.guest)} kadarı üye`}
        />
        <Kpi
          label="Telefondan giren"
          value={deviceTotal ? `%${percentOf(devices.mobile || 0, deviceTotal)}` : "—"}
          note={deviceTotal > 0 && `Bilgisayar %${percentOf(devices.desktop || 0, deviceTotal)}, tablet %${percentOf(devices.tablet || 0, deviceTotal)}`}
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel icon="globe" title="Ülkeler" note="İstek sayısı ve oranı.">
          {!data ? (
            <Skeleton rows={5} height={30} />
          ) : data.countries.length === 0 ? (
            <Empty icon="globe" title="Bu dönemde ziyaret yok" />
          ) : (
            <ul className="space-y-3.5">
              {data.countries.map((c) => (
                <BarRow
                  key={c.country}
                  percent={c.percentage}
                  label={
                    <>
                      <Flag code={c.country} url={c.flagUrl} />
                      {c.countryName}
                    </>
                  }
                  value={fmt(c.count)}
                  note={`%${c.percentage}, ${fmt(c.uniqueIps)} kişi`}
                />
              ))}
            </ul>
          )}
        </Panel>
        <Panel icon="doc" title="En çok bakılan sayfalar" note="İstek sayısı.">
          {!data ? (
            <Skeleton rows={5} height={30} />
          ) : data.topPages.length === 0 ? (
            <Empty icon="doc" title="Bu dönemde ziyaret yok" />
          ) : (
            <ul className="space-y-3.5">
              {data.topPages.map((p) => (
                <BarRow key={p.path} percent={(p.count / maxPage) * 100} label={<span className="[overflow-wrap:anywhere]">{pageName(p.path)}</span>} value={fmt(p.count)} />
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel
        icon="eye"
        title="Son ziyaretler"
        note={`Siteye gelen son ${fmt(recent.length)} istek. Satıra dokununca o adresin bütün gezintisi açılır.`}
        actions={<SearchBox value={query} onChange={setQuery} placeholder="Adres, ülke, sayfa, üye ara" />}
        flush
      >
        <div className="overflow-x-auto px-4 pb-4 sm:px-5">
          <Seg
            label="Kim"
            value={who}
            onChange={setWho}
            options={(
              [
                ["all", "Tümü"],
                ["users", "Üyeler"],
                ["guests", "Misafirler"],
                ["foreign", "Yurt dışı"],
                ["bots", "Botlar"],
              ] as const
            ).map(([key, label]) => ({ value: key, label, count: recent.filter(WHO[key]).length }))}
          />
        </div>
        {!data ? (
          <div className="px-4 pb-5 sm:px-5">
            <Skeleton rows={6} />
          </div>
        ) : visitors.length === 0 ? (
          <div className="px-4 pb-5 sm:px-5">
            <Empty icon="eye" title={query || who !== "all" ? "Süzgece uyan ziyaret yok" : "Henüz ziyaret yok"} note={!query && who === "all" ? "Siteyi yeni bir sekmede açınca burada görünür." : undefined} />
          </div>
        ) : (
          <div className="max-h-[640px] overflow-auto border-t border-[var(--border)]">
            <table className="admin-table stack">
              <thead>
                <tr>
                  <th>Sayfa</th>
                  <th>Kim</th>
                  <th>Nereden</th>
                  <th>Cihaz</th>
                  <th>Adres</th>
                  <th className="n">Ne zaman</th>
                </tr>
              </thead>
              <tbody>
                {visitors.map((v) => (
                  <tr key={v._id} {...openRow(() => setOpenIp(v.ip))} title="Bu adresin gezintisini aç">
                    <td className="font-semibold [overflow-wrap:anywhere] sm:max-w-[260px]">{pageName(v.path)}</td>
                    <td data-label="Kim">
                      <Who visitor={v} />
                    </td>
                    <td data-label="Nereden">
                      <span className="inline-flex items-center gap-2">
                        <Flag code={v.country} url={v.flagUrl} />
                        {[v.countryName, v.city].filter(Boolean).join(", ")}
                      </span>
                    </td>
                    <td data-label="Cihaz" className="text-[var(--muted)]">
                      {[DEVICE[v.device], v.browser, v.os].filter(Boolean).join(", ")}
                    </td>
                    <td data-label="Adres" className="num text-[13px] text-[var(--muted)]">
                      {v.ip}
                    </td>
                    <td data-label="Ne zaman" className="n whitespace-nowrap text-[var(--muted)]">
                      {formatRelativeTr(new Date(v.createdAt)) || "az önce"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {openIp && <IpModal ip={openIp} onClose={() => setOpenIp(null)} />}
    </>
  );
}

function Who({ visitor: v }: { visitor: VisitorRow }) {
  if (isBot(v)) return <Pill tone="mute">{v.botName || "Bot"}</Pill>;
  if (!v.isRegistered) return <span className="text-[var(--muted)]">Misafir</span>;
  return (
    <span className="inline-flex flex-col items-start gap-1 max-sm:items-end">
      <Pill tone="ok">Üye</Pill>
      <span className="text-xs text-[var(--muted)] [overflow-wrap:anywhere]">{v.userEmail || v.userName}</span>
    </span>
  );
}

function Flag({ code, url }: { code: string; url?: string }) {
  const src = url || (code ? `https://flagcdn.com/w40/${code.toLowerCase()}.png` : "");
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" loading="lazy" className="h-3.5 w-5 shrink-0 rounded-[3px] border border-[var(--border)] object-cover" />
  ) : (
    <Icon name="globe" size={16} className="text-[var(--muted)]" />
  );
}

function BarRow({ label, value, note, percent }: { label: ReactNode; value: string; note?: string; percent: number }) {
  return (
    <li>
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span className="flex min-w-0 items-center gap-2 font-medium text-[var(--text)]">{label}</span>
        <span className="num shrink-0 font-semibold text-[var(--text)]">
          {value}
          {note && <span className="ml-2 text-xs font-normal text-[var(--muted)]">{note}</span>}
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]" aria-hidden>
        <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.max(percent, 1)}%` }} />
      </div>
    </li>
  );
}

/** Bir adresin sitedeki bütün adımları, en yenisi üstte. */
function IpModal({ ip, onClose }: { ip: string; onClose: () => void }) {
  const [detail, setDetail] = useState<IpDetail | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`/api/admin/traffic?ip=${encodeURIComponent(ip)}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((json) => active && setDetail({ ...json, visits: json.visits || [] }))
      .catch(() => active && setDetail({ visits: [] }));
    return () => {
      active = false;
    };
  }, [ip]);

  const last = detail?.visits[0];
  return (
    <Modal
      title={
        <span className="flex flex-wrap items-center gap-2.5">
          <span className="num [overflow-wrap:anywhere]">{ip}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              void navigator.clipboard.writeText(ip);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            <Icon name={copied ? "check" : "copy"} size={14} />
            {copied ? "Kopyalandı" : "Kopyala"}
          </button>
        </span>
      }
      note="Bu adresin sitedeki gezintisi, en yenisi üstte."
      onClose={onClose}
    >
      {!detail && <Skeleton rows={6} />}
      {detail && !last && <Empty icon="eye" title="Bu adrese ait kayıt bulunamadı" />}
      {detail && last && (
        <>
          <Figures
            items={[
              { label: "Sayfa", value: fmt(detail.totalActions || detail.visits.length) },
              { label: "Kim", text: true, value: last.isRegistered ? last.userEmail || last.userName || "Üye" : isBot(last) ? last.botName || "Bot" : "Misafir" },
              { label: "Nereden", text: true, value: [last.countryName, last.city].filter(Boolean).join(", ") },
              { label: "Cihaz", text: true, value: [DEVICE[last.device], last.browser, last.os].filter(Boolean).join(", ") },
            ]}
          />
          <ol className="relative space-y-4 before:absolute before:bottom-2 before:left-[5px] before:top-2 before:w-px before:bg-[var(--border-strong)]">
            {detail.visits.map((step, index) => (
              <li key={step._id || index} className="relative pl-7">
                <span aria-hidden className={`absolute left-0 top-[6px] h-[11px] w-[11px] rounded-full border-2 border-[var(--bg-soft)] ${index === 0 ? "bg-[var(--accent)]" : "bg-[var(--faint)]"}`} />
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <p className="text-sm font-semibold text-[var(--text)] [overflow-wrap:anywhere]">{pageName(step.path)}</p>
                  <time className="text-xs text-[var(--muted)]" title={trDateTime(step.createdAt)}>
                    {formatRelativeTr(new Date(step.createdAt)) || "az önce"}
                  </time>
                </div>
                {step.referrer && <p className="mt-0.5 text-xs text-[var(--muted)] [overflow-wrap:anywhere]">Geldiği yer: {step.referrer}</p>}
              </li>
            ))}
          </ol>
        </>
      )}
    </Modal>
  );
}
