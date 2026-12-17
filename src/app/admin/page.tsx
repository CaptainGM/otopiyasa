import { redirect } from "next/navigation";
import { AdminDashboard } from "@/components/admin/AdminDashboard";
import { loadAdminOverview } from "@/lib/admin-overview";
import { requireAdmin } from "@/lib/auth";
import { cached } from "@/lib/cache";
import { collectHealthSnapshot, evaluateHealth } from "@/lib/health-check";
import { connectDB } from "@/lib/mongodb";

export const metadata = { title: "Yönetim | OtoPiyasa" };
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const admin = await requireAdmin();
  if (!admin) {
    redirect("/login?next=/admin");
  }

  await connectDB();

  // Sunucuda yalnız ilk açılan bölümün verisi okunur; ağır listeler kendi bölümlerinde, arka planda sırayla yüklenir.
  const overview = await loadAdminOverview().catch((err) => {
    console.error("AdminPage özet veri yükleme hatası:", err);
    return null;
  });
  const stats = overview?.stats;

  // Anlık sistem sağlığı (yalnızca okuma; 60 sn önbellekli)
  const healthAt = new Date();
  const healthIssues = await cached("admin:healthIssues", 60 * 1000, () => collectHealthSnapshot(healthAt).then(evaluateHealth)).catch(() => []);

  return (
    <AdminDashboard
      stats={{
        active: stats?.active ?? 0,
        archived: stats?.archived ?? 0,
        users: stats?.users ?? 0,
        subscriptions: stats?.subscriptions ?? 0,
        comments: stats?.comments ?? 0,
        unverified: stats?.unverified ?? 0,
      }}
      openReportsCount={overview?.pending.reports ?? 0}
      healthIssues={healthIssues}
      healthAt={healthAt}
      auditRows={overview?.audit ?? []}
    />
  );
}
