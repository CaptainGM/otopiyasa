import { connectDB } from "@/lib/mongodb";
import { AuditLog } from "@/models/AuditLog";
import { Car } from "@/models/Car";
import { Comment } from "@/models/Comment";
import { Report } from "@/models/Report";
import { Subscription } from "@/models/Subscription";
import { SupportRequest } from "@/models/SupportRequest";
import { User } from "@/models/User";
import { cached, CACHE_TTL } from "@/lib/cache";
import { UNVERIFIED_ARABAM_FILTER } from "@/lib/unverified-listings";

/** Yönetim panelinin giriş ekranındaki sayaçlar. Sayılamayan değer 0 değil null döner; ekranda "—" görünür. */
export interface AdminOverviewStats {
  active: number | null;
  archived: number | null;
  users: number | null;
  subscriptions: number | null;
  comments: number | null;
  unverified: number | null;
}

/** Yöneticinin kararını bekleyen işler. */
export interface AdminPending {
  reports: number | null;
  requests: number | null;
  listings: number | null;
  business: number | null;
}

export interface AdminAuditRow {
  id: string;
  action: string;
  targetLabel: string;
  targetId: string | null;
  reason: string;
  actor: string;
  createdAt: string;
}

interface AuditDoc {
  _id: unknown;
  action?: string;
  targetLabel?: string;
  targetId?: unknown;
  reason?: string;
  actor?: string;
  createdAt: Date;
}

const AUDIT_LIMIT = 30;
const count = (query: PromiseLike<number>) => Promise.resolve(query).catch(() => null);

/** Web paneli (app/admin/page.tsx) ve mobil uygulama (/api/admin/overview) aynı özeti buradan okur. */
export async function loadAdminOverview(): Promise<{ stats: AdminOverviewStats; pending: AdminPending; audit: AdminAuditRow[] }> {
  await connectDB();
  const [carStats, users, subscriptions, comments, unverified, reports, requests, listings, business, audit] = await Promise.all([
    cached("admin:carStats", CACHE_TTL.medium, async () => {
      const [activeCount, removedCount] = await Promise.all([Car.countDocuments({ status: "active" }), Car.countDocuments({ status: "removed" })]);
      return { activeCount, removedCount };
    }).catch(() => null),
    count(User.estimatedDocumentCount()),
    count(Subscription.estimatedDocumentCount()),
    count(Comment.estimatedDocumentCount()),
    cached("admin:unverifiedCount", CACHE_TTL.short, () => Car.countDocuments(UNVERIFIED_ARABAM_FILTER)).catch(() => null),
    count(Report.countDocuments({ status: "open" })),
    count(SupportRequest.countDocuments({ status: { $in: ["open", "in_review"] } })),
    count(Car.countDocuments({ sourceSite: "user", moderationStatus: "pending" })),
    count(User.countDocuments({ businessStatus: "pending" })),
    loadAudit().catch(() => []),
  ]);

  return {
    stats: { active: carStats?.activeCount ?? null, archived: carStats?.removedCount ?? null, users, subscriptions, comments, unverified },
    pending: { reports, requests, listings, business },
    audit,
  };
}

/** Son yönetici işlemleri. Eski ilan onay/red kayıtlarında ilan kimliği yoktu; başlıktan tamamlanır. */
async function loadAudit(): Promise<AdminAuditRow[]> {
  const rows = await AuditLog.find().sort({ createdAt: -1 }).limit(AUDIT_LIMIT).lean<AuditDoc[]>();
  const lacksId = (r: AuditDoc) => !r.targetId && Boolean(r.targetLabel) && (r.action === "listing_approved" || r.action === "listing_rejected");
  const missing = rows.filter(lacksId).map((r) => r.targetLabel!);
  const byTitle = new Map<string, string>();
  if (missing.length > 0) {
    const cars = await Car.find({ title: { $in: missing } }).select("_id title").lean<Array<{ _id: unknown; title: string }>>();
    for (const car of cars) byTitle.set(car.title, String(car._id));
  }
  return rows.map((row) => ({
    id: String(row._id),
    action: String(row.action || ""),
    targetLabel: String(row.targetLabel || ""),
    targetId: row.targetId ? String(row.targetId) : lacksId(row) ? (byTitle.get(row.targetLabel!) ?? null) : null,
    reason: String(row.reason || ""),
    actor: String(row.actor || ""),
    createdAt: new Date(row.createdAt).toISOString(),
  }));
}
