import { describe, expect, it } from "vitest";
import {
  hasListingPhoto,
  isContentIncomplete,
  isPlaceholderDescription,
  isRealSellerNote,
  PLACEHOLDER_DESCRIPTION_RE,
} from "./listing-content";

const title = "Volkswagen Golf 1.6 TDI Comfortline";

describe("isRealSellerNote", () => {
  it("kısa ama gerçek notları açıklama sayar", () => {
    expect(isRealSellerNote("Temiz araç")).toBe(true);
    expect(isRealSellerNote("Acil satılık")).toBe(true);
    expect(isRealSellerNote("Temiz")).toBe(true);
  });

  it("boş geçilmiş alanları açıklama saymaz", () => {
    expect(isRealSellerNote("")).toBe(false);
    expect(isRealSellerNote(null)).toBe(false);
    expect(isRealSellerNote(" . - ")).toBe(false);
    expect(isRealSellerNote("ok")).toBe(false);
    expect(isRealSellerNote("2020 / 150")).toBe(false);
  });
});

describe("isPlaceholderDescription", () => {
  it("ayrıştırıcının yer tutucusunu ve başlık tekrarını yakalar", () => {
    expect(isPlaceholderDescription(`${title} - Arabam ilanı`, title)).toBe(true);
    expect(isPlaceholderDescription(`${title} - Sahibinden ilanı`, title)).toBe(true);
    expect(isPlaceholderDescription(title, title)).toBe(true);
    expect(isPlaceholderDescription(`  ${title} `, title)).toBe(true);
    expect(isPlaceholderDescription("", title)).toBe(true);
    expect(isPlaceholderDescription(undefined, title)).toBe(true);
  });

  it("satıcının yazdığı metne dokunmaz", () => {
    expect(isPlaceholderDescription("Detaylı bilgi için arayınız", title)).toBe(false);
    expect(isPlaceholderDescription("Temiz araç", title)).toBe(false);
    // Kaynak adı geçen gerçek metin yer tutucu sayılmaz (yalnız sondaki kalıp).
    expect(isPlaceholderDescription("Arabam ilanı olarak da yayında, hatasız boyasız.", title)).toBe(false);
  });

  it("veritabanı aday koşulundaki kalıpla aynı", () => {
    expect(PLACEHOLDER_DESCRIPTION_RE.test(`${title} - Arabam ilanı`)).toBe(true);
    expect(PLACEHOLDER_DESCRIPTION_RE.test("Hatasız boyasız")).toBe(false);
  });
});

describe("isContentIncomplete", () => {
  const ok = { title, description: "Bakımları yeni yapıldı, hatasız.", imageUrl: "https://img.example/1.jpg", images: ["https://img.example/1.jpg"] };

  it("fotoğraflı ve açıklamalı ilan yayın şartını karşılar", () => {
    expect(isContentIncomplete(ok)).toBe(false);
  });

  it("fotoğrafsız ilan eksiktir (boş metinler fotoğraf sayılmaz)", () => {
    expect(isContentIncomplete({ ...ok, imageUrl: "", images: [] })).toBe(true);
    expect(isContentIncomplete({ ...ok, imageUrl: null, images: ["", "  "] })).toBe(true);
    expect(hasListingPhoto({ imageUrl: "", images: ["https://img.example/2.jpg"] })).toBe(true);
    expect(hasListingPhoto({ imageUrl: "https://img.example/2.jpg" })).toBe(true);
  });

  it("açıklaması yer tutucu olan ilan eksiktir", () => {
    expect(isContentIncomplete({ ...ok, description: `${title} - Arabam ilanı` })).toBe(true);
    expect(isContentIncomplete({ ...ok, description: title })).toBe(true);
  });
});
