import { isProxyableImage, proxiedImageUrl } from "@/lib/image-proxy";

const ARABAM_SIZE_LADDER = ["800x600", "1920x1080"];

const ARABAM_SIZE_RE = /_(\d{2,4}x\d{2,4})(\.(?:jpe?g|png|webp))(\?.*)?$/i;

export const CARD_IMAGE_SIZE = "800x600";

/**
 * Kart küçük resmi için daha hafif varyant. Kartta en çok ~480 px genişlik gösterilir; kaynak
 * sitelerin galeri görselleri ise 1920 px geliyor (ölçüldü):
 *  - Carvak   w_1920,h_1080 → w_640,h_360     266 KB → 65 KB
 *  - Otoplus  _1920x1080    → _1280x720       135 KB → 66 KB (daha küçük boyutlar 403 veriyor)
 *  - Otokoç   /car/640x/    → /car/450x/       52 KB → 34 KB
 * Varyant yüklenemezse çağıran orijinal adresi yedek olarak verir (bkz. CardGallery).
 *
 * Küçük boyut sunmayan kaynaklar (VavaCars ve eski Carvak kayıtları 0,5–1 MB, Otomerkezi ~140 KB, Otoplus 118 KB) sunucuda
 * 480 px WebP'ye küçültülür (/api/img): 6–12 KB.
 */
export function cardImageUrl(url: string): string {
  if (!url) return url;
  if (isProxyableImage(url)) return proxiedImageUrl(url, 480);
  // Arabam kart görseli: 800x600 (~80 KB) yerine aynı oranda 580x435 (~59 KB). Kartta en çok ~360 CSS px gösterilir; ilk ekranda
  // altı görsel bant genişliğini paylaştığı için bu fark ilk görünümü belirgin biçimde hızlandırır (ölçüldü: LCP ~2,2 sn).
  // Yalnızca 580x435'in doğrulandığı arbstorage alanı (arbimg1 gibi diğer Arabam alanları dokunulmadan kalır).
  if (/arbstorage\.mncdn\.com\//.test(url) && /_(800x600|1920x1080)\.(jpe?g|png|webp)(\?|$)/i.test(url)) {
    return url.replace(/_(800x600|1920x1080)(\.(?:jpe?g|png|webp))/i, "_580x435$2");
  }
  if (url.includes("img.carvak.co/") && url.includes("w_1920,h_1080")) {
    return url.replace("w_1920,h_1080", "w_640,h_360");
  }
  if (url.includes("cdn.otoplus.com/") && /_1920x1080.(jpe?g|webp|png)/i.test(url)) {
    return url.replace("_1920x1080.", "_1280x720.");
  }
  if (url.includes("2el-cdn.otokoc.com.tr/") && url.includes("/car/640x/")) {
    return url.replace("/car/640x/", "/car/450x/");
  }
  return url;
}

/**
 * Adresteki boşluk/Türkçe harf gibi geçersiz karakterleri kodlar; ZATEN kodlanmış kısımlara (%XX) dokunmaz.
 * Eskiden `encodeURI(decodeURI(url))` kullanılıyordu: decodeURI ayrılmış karakterlerin (%3A, %2F) kodunu çözmediği için
 * `/api/img?u=https%3A%2F%2F...` adresi `%253A` olarak ÇİFT kodlanıyor, görsel sunucusu 400 verip Otoplus,
 * Otomerkezi, VavaCars ve Carvak fotoğraflarının hiçbiri yüklenmiyordu.
 */
export function sanitizeImageUrl(url: string | undefined): string {
  if (!url || typeof url !== "string") return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  return trimmed
    .replace(/%(?![0-9a-fA-F]{2})/g, "%25")
    .replace(/[^!-~]|["<>\^`{|}]/gu, (char) => encodeURIComponent(char));
}

/**
 * Ara boyut 580x435 yalnızca Arabam'ın arbstorage alanında var (bkz. cardImageUrl). Galeri bu tercihi her kaynağa uyguluyordu:
 * DOD gibi aynı adlandırmayı kullanan kaynaklarda 404 dönüyor, ana fotoğraf yedeğe düşene kadar bir istek boşa gidiyor ve komşu
 * fotoğraf ön yüklemesi hiç işe yaramıyordu.
 */
function sizeAvailable(url: string, size: string): boolean {
  return size !== "580x435" || /arbstorage\.mncdn\.com\//.test(url);
}

export function sizeVariants(url: string, preferSize?: string): string[] {
  const match = url.match(ARABAM_SIZE_RE);
  if (!match) return [url];
  if (preferSize && !sizeAvailable(url, preferSize)) preferSize = undefined;

  const [, currentSize, ext, query = ""] = match;
  const swap = (size: string) => url.replace(ARABAM_SIZE_RE, `_${size}${ext}${query}`);

  const sizes = [currentSize, ...ARABAM_SIZE_LADDER.filter((s) => s !== currentSize)];
  if (preferSize) {
    const rest = sizes.filter((s) => s !== preferSize);
    sizes.length = 0;
    sizes.push(preferSize, ...rest);
  }

  const out: string[] = [];
  for (const size of sizes) {
    const candidate = size === currentSize ? url : swap(size);
    if (!out.includes(candidate)) out.push(candidate);
  }
  return out;
}

/**
 * Bir araç için denenecek görsel adaylarının sıralı listesi.
 *
 * Sıra önemli: önce ANA fotoğrafın tüm boyut varyantları (bozuk ilanlarda ikinci
 * denemede resim gelir), ardından galerideki diğer fotoğraflar.
 */
export function imageCandidates(
  src: string | undefined,
  fallbacks: string[] = [],
  maxPhotos = 6,
  preferSize?: string
): string[] {
  const photos: string[] = [];
  for (const url of [src, ...fallbacks]) {
    if (!url || typeof url !== "string" || !url.trim() || photos.includes(url)) continue;
    photos.push(url);
    if (photos.length >= maxPhotos) break;
  }

  const candidates: string[] = [];
  for (const photo of photos) {
    for (const variant of sizeVariants(photo, preferSize)) {
      if (!candidates.includes(variant)) candidates.push(variant);
    }
  }
  return candidates;
}
