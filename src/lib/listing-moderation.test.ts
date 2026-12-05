import { beforeEach, describe, expect, it, vi } from "vitest";

const aiModerate = vi.fn();
vi.mock("@/lib/gemini", () => ({
  moderateListing: (...args: unknown[]) => aiModerate(...args),
  analyzeCarPhoto: vi.fn(),
  isGeminiConfigured: () => true,
}));
vi.mock("@/models/Car", () => ({ Car: { find: vi.fn() } }));

import { moderateNewListing } from "./listing-moderation";

const base = { brand: "Renault", model: "Clio", year: 2018, price: 750_000, mileage: 90_000, city: "İstanbul", skipRelativeFloor: true };

describe("moderateNewListing", () => {
  beforeEach(() => aiModerate.mockReset());

  it("yapay zeka araç dilini (sürtük, yamuk) küfür sanıp reddederse ilanı yine yayınlar", async () => {
    aiModerate.mockResolvedValue({ approved: false, reason: "Hakaret içeriyor.", category: "kufur" });
    const out = await moderateNewListing({ ...base, description: "Sağ arka jantta sürtük var, kaput hafif yamuk. Bakımları yapıldı." });
    expect(out.status).toBe("approved");
  });

  it("araç terimi olmayan metinde yapay zekanın küfür reddi geçerli kalır", async () => {
    aiModerate.mockResolvedValue({ approved: false, reason: "Hakaret içeriyor.", category: "kufur" });
    const out = await moderateNewListing({ ...base, description: "Alıcıya kaba sözler içeren bir metin." });
    expect(out.status).toBe("rejected");
  });

  it("yapay zekanın başka gerekçeli reddi (dolandırıcılık) araç terimi olsa da geçerli kalır", async () => {
    aiModerate.mockResolvedValue({ approved: false, reason: "Şüpheli ödeme talebi.", category: "dolandiricilik" });
    const out = await moderateNewListing({ ...base, description: "Sürtük var. Yurt dışındayım, aracı kargoyla gönderirim." });
    expect(out.status).toBe("rejected");
  });

  it("kural tabanlı filtre gerçek küfrü yapay zekaya sormadan reddeder", async () => {
    const out = await moderateNewListing({ ...base, description: "alıcı değilsen siktir git" });
    expect(out.status).toBe("rejected");
    expect(aiModerate).not.toHaveBeenCalled();
  });
});
