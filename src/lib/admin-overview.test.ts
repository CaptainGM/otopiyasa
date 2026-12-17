import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ audit: [] as unknown[], titles: [] as unknown[], failUsers: false }));

vi.mock("@/lib/mongodb", () => ({ connectDB: vi.fn() }));
vi.mock("@/lib/cache", () => ({ CACHE_TTL: { short: 1, medium: 1 }, cached: (_key: string, _ttl: number, load: () => unknown) => load() }));
vi.mock("@/models/User", () => ({
  User: { estimatedDocumentCount: async () => (state.failUsers ? Promise.reject(new Error("bağlantı yok")) : 42), countDocuments: async () => 1 },
}));
vi.mock("@/models/Subscription", () => ({ Subscription: { estimatedDocumentCount: async () => 7 } }));
vi.mock("@/models/Comment", () => ({ Comment: { estimatedDocumentCount: async () => 3 } }));
vi.mock("@/models/Report", () => ({ Report: { countDocuments: async () => 2 } }));
vi.mock("@/models/SupportRequest", () => ({ SupportRequest: { countDocuments: async () => 4 } }));
vi.mock("@/models/Car", () => ({
  Car: {
    countDocuments: async (query: Record<string, unknown>) => (query.status === "active" ? 100 : query.status === "removed" ? 250 : 5),
    find: () => ({ select: () => ({ lean: async () => state.titles }) }),
  },
}));
vi.mock("@/models/AuditLog", () => ({ AuditLog: { find: () => ({ sort: () => ({ limit: () => ({ lean: async () => state.audit }) }) }) } }));

import { loadAdminOverview } from "@/lib/admin-overview";

beforeEach(() => {
  state.audit = [];
  state.titles = [];
  state.failUsers = false;
});

describe("loadAdminOverview", () => {
  it("sayaçları ve bekleyen işleri tek yanıtta toplar", async () => {
    const overview = await loadAdminOverview();
    expect(overview.stats).toMatchObject({ active: 100, archived: 250, users: 42, subscriptions: 7, comments: 3 });
    expect(overview.pending).toEqual({ reports: 2, requests: 4, listings: 5, business: 1 });
  });

  it("sayılamayan değer sıfır gibi görünmez, null döner", async () => {
    state.failUsers = true;
    const overview = await loadAdminOverview();
    expect(overview.stats.users).toBeNull();
    expect(overview.stats.active).toBe(100);
  });

  it("kimliği eksik eski onay kaydı ilan başlığından tamamlanır, başka işlemlere dokunulmaz", async () => {
    const createdAt = new Date("2026-12-10T10:00:00Z");
    state.audit = [
      { _id: "a1", action: "listing_approved", targetLabel: "Örnek ilan", actor: "Yönetici", createdAt },
      { _id: "a2", action: "comment_deleted", targetLabel: "Örnek ilan", actor: "Yönetici", reason: "uygunsuz", createdAt },
    ];
    state.titles = [{ _id: "car1", title: "Örnek ilan" }];
    const { audit } = await loadAdminOverview();
    expect(audit[0]).toMatchObject({ id: "a1", targetId: "car1", createdAt: createdAt.toISOString() });
    expect(audit[1]).toMatchObject({ id: "a2", targetId: null, reason: "uygunsuz" });
  });
});
