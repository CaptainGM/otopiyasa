import { redirect } from "next/navigation";
import { AdminDashboard } from "@/components/admin/AdminDashboard";
import { collectHealthSnapshot, evaluateHealth } from "@/lib/health-check";
import { UNVERIFIED_ARABAM_FILTER } from "@/lib/unverified-listings";
import { requireAdmin } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { AuditLog } from "@/models/AuditLog";
import { Car } from "@/models/Car";
import { Comment } from "@/models/Comment";
import { Report } from "@/models/Report";
import { Subscription } from "@/models/Subscription";
import { User } from "@/models/User";
import { cached, CACHE_TTL } from "@/lib/cache";

export const metadata = { title: "Yönetim | OtoPiyasa" };
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const admin = await requireAdmin();
  if (!admin) {
    redirect("/login?next=/admin");
  }

  await connectDB();

  // Sunucuda yalnız ilk açılan bölümün verisi okunur; ağır listeler kendi bölümlerinde, arka planda sırayla yüklenir.
  let carStats = { activeCount: 0, removedCount: 0 };
  let userCount = 0;
  let subCount = 0;
  let commentCount = 0;
  let unverifiedCount = 0;
  let openReportsCount = 0;
  let auditRows: any[] = [];

  try {
    const [statsResult, uCount, sCount, cCount, unvCount, repCount, audits] = await Promise.all([
      cached("admin:carStats", CACHE_TTL.medium, async () => {
        const [activeCount, removedCount] = await Promise.all([
          Car.countDocuments({ status: "active" }),
          Car.countDocuments({ status: "removed" }),
        ]);
        return { activeCount, removedCount };
      }).catch(() => ({ activeCount: 0, removedCount: 0 })),
      User.estimatedDocumentCount().catch(() => 0),
      Subscription.estimatedDocumentCount().catch(() => 0),
      Comment.estimatedDocumentCount().catch(() => 0),
      cached("admin:unverifiedCount", CACHE_TTL.short, () => Car.countDocuments(UNVERIFIED_ARABAM_FILTER)).catch(() => 0),
      Report.countDocuments({ status: "open" }).catch(() => 0),
      AuditLog.find().sort({ createdAt: -1 }).limit(30).lean().catch(() => []),
    ]);

    carStats = statsResult || carStats;
    userCount = uCount;
    subCount = sCount;
    commentCount = cCount;
    unverifiedCount = unvCount;
    openReportsCount = repCount;
    auditRows = audits || [];

    // İlan onay/red loglarında hedef araç kimliği eksikse başlıktan tamamla (eski loglar için)
    const missingTitles = auditRows
      .filter((r) => !r.targetId && r.targetLabel && (r.action === "listing_approved" || r.action === "listing_rejected"))
      .map((r) => r.targetLabel);
    if (missingTitles.length > 0) {
      const matchedCars = await Car.find({ title: { $in: missingTitles } }).select("_id title").lean();
      const titleToId = new Map(matchedCars.map((c: any) => [c.title, String(c._id)]));
      for (const row of auditRows) {
        if (!row.targetId && row.targetLabel && titleToId.has(row.targetLabel)) {
          row.targetId = titleToId.get(row.targetLabel);
        }
      }
    }
  } catch (err) {
    console.error("AdminPage özet veri yükleme hatası:", err);
  }

  // Anlık sistem sağlığı (yalnızca okuma; 60 sn önbellekli)
  const healthAt = new Date();
  const healthIssues = await cached("admin:healthIssues", 60 * 1000, () => collectHealthSnapshot(healthAt).then(evaluateHealth)).catch(() => []);

  return (
    <AdminDashboard
      stats={{
        active: carStats.activeCount,
        archived: carStats.removedCount,
        users: userCount,
        subscriptions: subCount,
        comments: commentCount,
        unverified: unverifiedCount,
      }}
      openReportsCount={openReportsCount}
      healthIssues={healthIssues}
      healthAt={healthAt}
      auditRows={auditRows.map((row) => ({
        id: String(row._id),
        action: String(row.action || ""),
        targetLabel: String(row.targetLabel || ""),
        targetId: row.targetId ? String(row.targetId) : null,
        reason: String(row.reason || ""),
        actor: String(row.actor || ""),
        createdAt: new Date(row.createdAt).toISOString(),
      }))}
    />
  );
}
