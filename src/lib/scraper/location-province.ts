import { TR_GEO } from "@/lib/tr-geo";

/**
 * KAYNAĞIN ŞUBE/KONUM METNİNDEN İL
 *
 * Kurumsal kaynaklar konumu şube adıyla yazıyor ("İSTANBUL MALTEPE MERKEZ", "SİLİVRİ", "OTOMERKEZİ GÜLSUYU"). Serbest metni
 * cityToCoords'a vermek güvenli değil: oradaki kısmi eşleşme ("…içeriyor mu") yanlış ile takılabilir. Burada yalnızca:
 *  1. metin bir il adıyla başlıyorsa o il ("İSTANBUL MALTEPE MERKEZ" → İstanbul),
 *  2. genel kelimeler (şube, merkez, bayi…) çıkınca geriye yalnızca TEK bir ile ait bir ilçe adı kalıyorsa o il
 *     ("SİLİVRİ" → İstanbul, "Maltepe Şubesi" → İstanbul)
 * kabul edilir. İlçe adı başka kelimelerle birlikteyse kabul edilmez: "Selim", "Güney", "Ulus", "Orta" gibi ilçe adları
 * kişi adı ya da sıradan kelime de olabiliyor. Hiçbiri yoksa (ör. "OTOMERKEZİ GÜLSUYU": mahalle adı) null; şehir tahmin edilmez.
 */
const fold = (s: string) =>
  s
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** "Mersin(içel)" gibi anahtarlar sade il adına çevrilir. */
const displayName = (key: string) => key.replace(/\s*\(.*\)\s*$/, "");

const PROVINCES: Array<{ name: string; tokens: string[] }> = Object.keys(TR_GEO).map((key) => ({
  name: displayName(key),
  tokens: fold(displayName(key)).split(" "),
}));

/** Konum metinlerinde il/ilçe bilgisi taşımayan kelimeler. */
const GENERIC_WORDS = new Set(["sube", "subesi", "merkez", "merkezi", "bayi", "bayisi", "showroom", "galeri", "galerisi", "otomerkezi"]);

/** Yalnızca tek bir ile ait ilçe adları (katlanmış yazım → il). İl merkezi ilçeleri (il adıyla aynı) 1. kuralda yakalanır. */
const DISTRICT_PROVINCE: Map<string, string> = (() => {
  const provinceKeys = new Set(PROVINCES.map((p) => p.tokens.join(" ")));
  const owners = new Map<string, Set<string>>();
  for (const [key, districts] of Object.entries(TR_GEO)) {
    for (const district of districts) {
      const d = fold(district);
      if (!d || provinceKeys.has(d)) continue;
      const set = owners.get(d) || new Set<string>();
      set.add(displayName(key));
      owners.set(d, set);
    }
  }
  const unique = new Map<string, string>();
  for (const [name, set] of owners) if (set.size === 1) unique.set(name, [...set][0]);
  return unique;
})();

export function provinceFromLocation(raw: string | null | undefined): string | null {
  const words = fold(raw || "").split(" ").filter((w) => w && !GENERIC_WORDS.has(w));
  if (!words.length) return null;
  for (const p of PROVINCES) {
    if (p.tokens.every((t, i) => words[i] === t)) return p.name;
  }
  return DISTRICT_PROVINCE.get(words.join(" ")) || null;
}
