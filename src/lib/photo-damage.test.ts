import { describe, expect, it } from "vitest";
import {
  parsePhotoFindings,
  photoPartId,
  resolvePhotoSide,
  viewOfShot,
  type PhotoShot,
  isDiagramPart,
  photoCondition,
  photoFindingSummary,
  suggestedPartState,
  unmarkedPhotoFindings,
  unseenSides,
  type PhotoFinding,
} from "./photo-damage";

const f = (part: string, type: PhotoFinding["type"], confidence: number, extra: Partial<PhotoFinding> = {}): PhotoFinding => ({
  part,
  type,
  severity: "orta",
  confidence,
  sideSure: true,
  note: "",
  ...extra,
});

describe("fotoğraf bulgularının ayrıştırılması", () => {
  it("bilinmeyen parça ve tür atılır, güven 0–1'e çekilir, aynı parça+tür en güvenlisiyle kalır", () => {
    const out = parsePhotoFindings(
      [
        { part: "sag_arka_kapi", type: "gocuk", severity: "orta", confidence: 0.55, photo: 2, sideSure: true, note: "alt kısımda" },
        { part: "sag_arka_kapi", type: "gocuk", severity: "agir", confidence: 85, photo: 9, sideSure: false, note: "yakın çekim" },
        { part: "motor", type: "cizik", confidence: 0.9 },
        { part: "on_tampon", type: "leke", confidence: 0.9 },
        { part: "on_tampon", type: "cizik", severity: "cok", confidence: -1 },
        null,
      ],
      6
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ part: "sag_arka_kapi", type: "gocuk", severity: "agir", confidence: 0.85, sideSure: false });
    // 6 fotoğraf var: 9. fotoğraf numarası geçersiz, atılır.
    expect(out[0].photo).toBeUndefined();
    expect(out[1]).toMatchObject({ part: "on_tampon", type: "cizik", severity: "hafif", confidence: 0 });
    expect(parsePhotoFindings("yok", 3)).toEqual([]);
  });

  it("görünmeyen yönler: hiçbir fotoğrafta görünmeyen taraf için hüküm verilmez", () => {
    const views = [
      viewOfShot({ shot: "genel", face: "on", nose: "saga" }),
      viewOfShot({ shot: "genel", face: "arka", nose: "uzaga" }),
      viewOfShot({ shot: "yakin", face: "belirsiz", nose: "belirsiz" }),
    ];
    expect(views).toEqual(["on_sag", "arka", "yakin"]);
    expect(unseenSides(views)).toEqual(["sol"]);
    expect(unseenSides(["yakin", "ic"])).toEqual(["on", "arka", "sol", "sag"]);
    expect(unseenSides(["arka_sol", "on_sag"])).toEqual([]);
  });
});

describe("eski istemciler için durum ve özet", () => {
  it("eşiği geçen kusur hasar, yalnız boya farkı boyalı, düşük güven temiz sayılır", () => {
    expect(photoCondition([f("kaput", "cizik", 0.8)])).toBe("damaged");
    expect(photoCondition([f("kaput", "boya_farki", 0.8)])).toBe("painted");
    expect(photoCondition([f("kaput", "cizik", 0.3)])).toBe("clean");
    expect(photoCondition([])).toBe("clean");
    // Şemada olmayan parça (tampon, ayna, jant) fiyat modeline girmez: tek başına durumu değiştirmez.
    expect(photoCondition([f("on_tampon", "cizik", 0.9), f("sag_ayna", "kirik", 0.9), f("jant", "cizik", 0.9)])).toBe("clean");
    expect(photoCondition([f("on_tampon", "cizik", 0.9), f("arka_kapi", "gocuk", 0.8)])).toBe("damaged");
    expect(isDiagramPart("arka_kapi")).toBe(true);
    expect(isDiagramPart("sag_on_camurluk")).toBe(true);
    expect(isDiagramPart("on_tampon")).toBe(false);
    expect(isDiagramPart("sol_ayna")).toBe(false);
    expect(photoFindingSummary([f("sag_arka_kapi", "gocuk", 0.8), f("on_tampon", "cizik", 0.7, { severity: "agir" }), f("tavan", "cizik", 0.2)])).toBe(
      "Arka Kapı (sağ olabilir): göçük/ezik (orta), Ön Tampon: çizik (ağır)"
    );
    expect(photoFindingSummary([f("sol_on_far", "kirik", 0.9), f("arka_kapi", "cizik", 0.9), f("sag_ayna", "kirik", 0.9)])).toBe(
      "Far (sol olabilir): kırık/çatlak (orta), Arka Kapı (taraf belirsiz): çizik (orta), Ayna (sağ olabilir): kırık/çatlak (orta)"
    );
  });
});

describe("şemada işaretlenmemiş hasar uyarısı", () => {
  const findings = [f("sag_arka_kapi", "gocuk", 0.8), f("sag_arka_kapi", "boya_farki", 0.65), f("on_tampon", "kirik", 0.9), f("kaput", "cizik", 0.3)];

  it("şemada orijinal duran parça ailesinde eşiği geçen kusur uyarı verir; öneri en ağır fiyat sınıfı, gördüğü taraf önde", () => {
    const out = unmarkedPhotoFindings(findings, []);
    expect(out.map((u) => u.key)).toEqual(["arka_kapi"]);
    expect(out[0].name).toBe("Arka Kapı");
    expect(out[0].findings).toHaveLength(2);
    expect(out[0].options).toEqual([
      { id: "sag_arka_kapi", name: "Sağ Arka Kapı", ai: true },
      { id: "sol_arka_kapi", name: "Sol Arka Kapı", ai: false },
    ]);
    // Göçük → lokal boyalı, boya farkı → boyalı; ikisi birden varsa boyalı önerilir.
    expect(out[0].suggested).toBe("boyali");
  });

  it("ailenin herhangi bir tarafı işaretliyse uyarı yok (yapay zeka tarafta yanılabiliyor); tampon şemada yok; düşük güvende uyarı yok", () => {
    expect(unmarkedPhotoFindings(findings, [{ id: "sag_arka_kapi", state: "lokal" }])).toEqual([]);
    expect(unmarkedPhotoFindings(findings, [{ id: "sol_arka_kapi", state: "boyali" }])).toEqual([]);
    expect(unmarkedPhotoFindings([f("on_tampon", "kirik", 0.95)], [])).toEqual([]);
    expect(unmarkedPhotoFindings([f("kaput", "cizik", 0.3)], null)).toEqual([]);
    const kaput = unmarkedPhotoFindings([f("kaput", "cizik", 0.7)], null);
    expect(kaput.map((u) => [u.key, u.suggested, u.options.map((o) => o.id)])).toEqual([["kaput", "lokal", ["kaput"]]]);
  });

  it("kırıkta fiyat sınıfı önerilmez, yalnız uyarılır", () => {
    expect(suggestedPartState("kirik")).toBeNull();
    expect(suggestedPartState("cizik")).toBe("lokal");
    expect(suggestedPartState("pas")).toBe("boyali");
    expect(unmarkedPhotoFindings([f("sol_on_kapi", "kirik", 0.9)], [])[0].suggested).toBeNull();
  });
});

describe("taraf fotoğraf geometrisinden", () => {
  const genel = (face: PhotoShot["face"], nose: PhotoShot["nose"]): PhotoShot => ({ shot: "genel", face, nose });

  it("yan ve çapraz çekimde görünen yan, aracın burnunun baktığı yöndür", () => {
    // Burun fotoğrafın sağına bakıyor: aracın sağ yanı görünüyor (yandan, ön çapraz, arka çapraz aynı).
    expect(resolvePhotoSide("arka_kapi", genel("yan", "saga"), "orta")).toEqual({ side: "sag", sure: true });
    expect(resolvePhotoSide("on_camurluk", genel("on", "saga"), "sol")).toEqual({ side: "sag", sure: true });
    expect(resolvePhotoSide("marspiyel", genel("arka", "sola"), "sag")).toEqual({ side: "sol", sure: true });
    expect(photoPartId("arka_kapi", "sag")).toBe("sag_arka_kapi");
  });

  it("önden çekimde fotoğrafın solu aracın sağı, arkadan çekimde fotoğrafın solu aracın solu", () => {
    expect(resolvePhotoSide("far", genel("on", "kameraya"), "sol")).toEqual({ side: "sag", sure: true });
    expect(resolvePhotoSide("stop", genel("arka", "uzaga"), "sol")).toEqual({ side: "sol", sure: true });
    // Ön çapraz çekimde de köşe parçası yatay yerden: burun sağa bakarken fotoğrafın solundaki ayna yakındaki sağ ayna.
    expect(resolvePhotoSide("ayna", genel("on", "saga"), "sol")).toEqual({ side: "sag", sure: true });
    expect(photoPartId("far", "sag")).toBe("sag_on_far");
    // Ortadaki köşe parçasının tarafı çıkmaz.
    expect(resolvePhotoSide("far", genel("on", "kameraya"), "orta")).toEqual({ side: null, sure: false });
  });

  it("burun yönü anlaşılan yakın çekimde geometri, anlaşılmayanda taraf yazılmaz", () => {
    expect(resolvePhotoSide("on_camurluk", { shot: "yakin", face: "yan", nose: "saga" }, "orta")).toEqual({ side: "sag", sure: true });
    const yakin: PhotoShot = { shot: "yakin", face: "belirsiz", nose: "belirsiz" };
    expect(resolvePhotoSide("arka_kapi", yakin, "sag")).toEqual({ side: null, sure: false });
    expect(photoPartId("arka_kapi", null)).toBe("arka_kapi");
    expect(resolvePhotoSide("kaput", genel("on", "kameraya"), "orta")).toEqual({ side: null, sure: true });
    expect(photoPartId("on_tampon", null)).toBe("on_tampon");
  });

  it("tarafı belirsiz bulguda iki taraf da seçenek, hiçbiri yapay zekanın tarafı sayılmaz", () => {
    const [parsed] = parsePhotoFindings([{ part: "arka_kapi", type: "gocuk", severity: "orta", confidence: 0.9, sideSure: false, note: "" }], 3);
    expect(parsed.part).toBe("arka_kapi");
    const [u] = unmarkedPhotoFindings([parsed], []);
    expect(u.sideSure).toBe(false);
    expect(u.options.map((o) => [o.id, o.ai])).toEqual([
      ["sol_arka_kapi", false],
      ["sag_arka_kapi", false],
    ]);
  });

  it("açı: uç ve burun yönünden", () => {
    expect(viewOfShot(genel("on", "saga"))).toBe("on_sag");
    expect(viewOfShot(genel("arka", "uzaga"))).toBe("arka");
    expect(viewOfShot(genel("yan", "sola"))).toBe("sol");
    expect(viewOfShot({ shot: "yakin", face: "belirsiz", nose: "belirsiz" })).toBe("yakin");
  });
});
