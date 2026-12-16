import { AdminCarsTable } from "@/components/AdminCarsTable";
import { AdminCommentsSection } from "@/components/AdminCommentsSection";
import { AdminRequestsQueue } from "@/components/AdminRequestsQueue";
import { AdminUsersTable } from "@/components/AdminUsersTable";
import { BusinessApprovals } from "@/components/BusinessApprovals";
import { DaemonStatsPanel } from "@/components/DaemonStatsPanel";
import { DailySummaryPanel } from "@/components/DailySummaryPanel";
import { FeatureStatusPanel } from "@/components/FeatureStatusPanel";
import { HomeWatcherPanel } from "@/components/HomeWatcherPanel";
import { OldestListingsPanel } from "@/components/OldestListingsPanel";
import { RareModelBoard } from "@/components/RareModelBoard";
import { ReportQueue } from "@/components/ReportQueue";
import { ScrapePanel } from "@/components/ScrapePanel";
import { SystemHealthCard } from "@/components/SystemHealthCard";
import { VisitorTrafficPanel } from "@/components/VisitorTrafficPanel";
import { AdminSection, AdminShell } from "@/components/admin/AdminShell";
import { AuditTimeline, type AuditRow } from "@/components/admin/AuditTimeline";
import { fmt, Kpi } from "@/components/admin/ui";
import type { HealthIssue } from "@/lib/health-check";

export interface AdminDashboardProps {
  stats: { active: number; archived: number; users: number; subscriptions: number; comments: number; unverified: number };
  openReportsCount: number;
  healthIssues: HealthIssue[];
  healthAt: Date;
  auditRows: AuditRow[];
}

/** Yönetim panelinin görünümü. Yetki denetimi ve veri okuma sayfada (app/admin/page.tsx); burada yalnız düzen var. */
export function AdminDashboard({ stats, openReportsCount, healthIssues, healthAt, auditRows }: AdminDashboardProps) {
  return (
    <AdminShell
      issueCount={healthIssues.length}
      links={[
        { href: "/admin/archive", label: "Piyasa arşivi", icon: "archive", count: stats.archived, countId: "admin-badge-archive" },
        { href: "/admin/unverified", label: "Kontrol edilmemiş", icon: "shield", count: stats.unverified },
      ]}
    >
      <AdminSection id="genel" group="İzleme" icon="grid" label="Genel bakış" note="Bugün ne değişti, sistem sağlıklı mı, son işlemler neler.">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi label="Aktif ilan" value={fmt(stats.active)} valueId="admin-stat-active" note="Şu an yayında" />
          <Kpi label="Piyasa arşivi" value={fmt(stats.archived)} valueId="admin-stat-archive" note="Yayından kalkan ilanlar" href="/admin/archive" />
          <Kpi label="Kontrol edilmemiş" value={fmt(stats.unverified)} note="Kaynağında hiç doğrulanmadı" href="/admin/unverified" />
          <Kpi label="Kullanıcı" value={fmt(stats.users)} note={`${fmt(stats.subscriptions)} abonelik, ${fmt(stats.comments)} yorum`} href="#admin-comments" />
        </div>
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 space-y-5">
            <DailySummaryPanel />
            <AuditTimeline rows={auditRows} />
          </div>
          <div className="min-w-0 space-y-5">
            <SystemHealthCard issues={healthIssues} checkedAt={healthAt} />
            <FeatureStatusPanel />
          </div>
        </div>
      </AdminSection>

      <AdminSection id="trafik" group="İzleme" icon="globe" label="Trafik" note="Siteye kim, nereden, hangi cihazla giriyor ve hangi sayfalara bakıyor.">
        <VisitorTrafficPanel />
      </AdminSection>

      <AdminSection id="motor" group="Veri toplama" icon="server" label="Sunucu motoru" note="7/24 çalışan motorun durumu, kaynak senkronları ve saat saat yaptığı iş.">
        <DaemonStatsPanel />
      </AdminSection>

      <AdminSection id="bekci" group="Veri toplama" icon="home" label="Bekçi" note="Evdeki bilgisayarda çalışan ilan doğrulayıcı: günlük iş, çalışma süresi ve kuyruk.">
        <HomeWatcherPanel />
      </AdminSection>

      <AdminSection id="tarama" group="Veri toplama" icon="radar" label="Elle tarama" note="Bir kaynağı hemen tara ve elle yapılan taramaların kayıtlarına bak.">
        <ScrapePanel />
      </AdminSection>

      <AdminSection id="eski" group="Veri toplama" icon="clock" label="Eski ilanlar" note="En uzun süredir doğrulanmayan ilanlar: tek tek ya da toplu dene, yayından kalkanı arşive al.">
        <OldestListingsPanel />
      </AdminSection>

      <AdminSection id="modeller" group="Veri toplama" icon="layers" label="Eksik modeller" note="Kaynakta olup sitede az görünen marka ve modeller.">
        <RareModelBoard />
      </AdminSection>

      <AdminSection id="ilan" group="İçerik" icon="car" label="İlanlar" note="Son güncellenen ilanlar, üyelerin ilanları ve onay bekleyenler.">
        <AdminCarsTable />
      </AdminSection>

      <AdminSection id="mod" group="İçerik" icon="users" label="Kullanıcılar" note="Üyeler, işletme başvuruları ve ilan yorumları.">
        <BusinessApprovals />
        <AdminUsersTable initialCount={stats.users} />
        <AdminCommentsSection />
      </AdminSection>

      <AdminSection id="sikayet" group="İçerik" icon="flag" label="Şikayet ve talepler" note="İlan ve sohbet şikayetleri ile genel talep formundan gelenler." badge={openReportsCount}>
        <ReportQueue />
        <AdminRequestsQueue />
      </AdminSection>
    </AdminShell>
  );
}
