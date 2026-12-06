/**
 * İLANIN PAKETİ (varyant): motor + donanım paketi. Kaynakların çoğu bunu kendi kategori adresinde yapılandırılmış olarak verir;
 * ilan başlığındaki pazarlama metnine ("HATASIZ", "150.000 KM", "Style 2019") bakılmaz.
 *
 *  - arabam: /ilan/<satıcı>-satilik-<marka>-<seri>-<motor>-<paket>/<başlık>/<no> → "fiat-egea-1-4-fire-easy"
 *  - dod: /arac-detay/<marka>-<model>-<motor>-<paket>-<no> → "fiat-egea-14-fire-95-hp-easy"
 *  - otokoc: /ilan/vasita-<kasa>-<marka>-<model>-<tam ad>-<no> → "ford-focus-ford-focus-15l-tdci-120ps-titanium-powershift"
 *  - carvak: /ikinci-el/<marka>-<model>-<motor_paket>-<kasa>-<yıl> → "renault-clio-10-tce-rs-line-hatchback"
 *  - otoplus: /<marka>/<model>/<tam ad>/... → "hyundai-tucson-1-6-t-gdi-prime-plus-dct"
 *  - otomerkezi, vavacars: başlık kaynağın kendi model + paket adıdır ("Chery Tiggo 7 Pro Luxury")
 *  - üye ilanı ve demo: anahtar yok (kullanıcının yazdığı serbest metin)
 *
 * Anahtar yalnızca AYNI kaynak içinde karşılaştırılabilir (adlandırma kaynaktan kaynağa değişir); aile içinde gruplama için kullanılır.
 */

export function slugifyVariant(text: string): string {
  return text
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function pathOf(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname);
  } catch {
    return "";
  }
}

export interface VariantSource {
  sourceSite?: string | null;
  listingUrl?: string | null;
  title?: string | null;
}

/** İlanın paket anahtarı; kaynak paketi vermiyorsa null. */
export function listingVariantKey(car: VariantSource): string | null {
  const url = car.listingUrl || "";
  const path = url ? pathOf(url) : "";
  let key = "";
  switch (car.sourceSite) {
    case "arabam": {
      const seg = path.split("/ilan/")[1]?.split("/")[0] ?? "";
      key = seg.replace(/^[a-z-]*?-satilik-/, "");
      break;
    }
    case "dod": {
      const seg = path.split("/arac-detay/")[1]?.split("/")[0] ?? "";
      key = seg.replace(/-\d+$/, "");
      break;
    }
    case "otokoc": {
      const seg = path.split("/ilan/")[1]?.split("/")[0] ?? "";
      key = seg.replace(/^vasita-[a-z]+-/, "").replace(/-\d+$/, "");
      break;
    }
    case "carvak": {
      const seg = path.split("/ikinci-el/")[1]?.split("/")[0] ?? "";
      key = seg.replace(/-\d{4}$/, "");
      break;
    }
    case "otoplus": {
      const parts = path.split("/").filter(Boolean);
      if (parts.length >= 3) key = `${parts[0]}-${parts[2]}`;
      break;
    }
    case "otomerkezi":
    case "vavacars": {
      // VavaCars başlığı yıl ve km ile biter ("... Comfort 2024 20.656 km").
      const title = (car.title || "").replace(/\s+(19|20)\d{2}\s+[\d.]+\s*km\s*$/i, "");
      key = title;
      break;
    }
    default:
      return null;
  }
  const slug = slugifyVariant(key);
  return slug.length >= 3 ? slug : null;
}

const UPPER_TOKENS = new Set(["tsi", "tdi", "tfsi", "dci", "tce", "crdi", "gdi", "mpi", "hdi", "cdi", "dsg", "dct", "edc", "cvt", "awd", "4x4", "suv", "gt", "gti", "rs", "st", "amg", "jtd", "vti", "mhev", "phev", "hev", "ev", "ecc"]);

/**
 * Ekranda gösterilecek paket adı: anahtardan marka ve model belirteçleri atılır, sayılar birleştirilir ("1-4" → "1.4").
 * "fiat-egea-1-4-fire-easy" (Fiat, Egea) → "1.4 Fire Easy". Hiç belirteç kalmazsa null.
 */
export function variantLabel(key: string | null | undefined, brand: string, model: string): string | null {
  if (!key) return null;
  const drop = new Set([...slugifyVariant(brand).split("-"), ...slugifyVariant(model).split("-")].filter(Boolean));
  const tokens = key.split("-").filter(Boolean);
  // Baştaki marka/model belirteçlerini at (otokoc adı tekrar eder: "ford-focus-ford-focus-...").
  let i = 0;
  while (i < tokens.length && drop.has(tokens[i])) i++;
  const rest = tokens.slice(i);
  if (rest.length === 0) return null;
  const out: string[] = [];
  for (let j = 0; j < rest.length; j++) {
    const t = rest[j];
    const next = rest[j + 1];
    // "1-4" → "1.4" (motor hacmi); "14" gibi bitişik yazımlara dokunulmaz.
    if (/^\d$/.test(t) && next && /^\d$/.test(next)) {
      out.push(`${t}.${next}`);
      j++;
      continue;
    }
    out.push(UPPER_TOKENS.has(t) ? t.toUpperCase() : /^\d/.test(t) ? t : t.charAt(0).toUpperCase() + t.slice(1));
  }
  return out.join(" ");
}
