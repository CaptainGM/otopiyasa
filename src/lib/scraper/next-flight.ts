import { jsonValueEnd } from "@/lib/scraper/arabam-list";

/**
 * Next.js (App Router) sayfaları sunucu verisini `self.__next_f.push([1,"..."])` parçalarıyla gömer. Parçalar JSON dizgisi
 * olarak çözülüp birleştirilir: elle kaçış kaldırmaktan (\\" → ") güvenilirdir, iç içe kaçışlı metinler bozulmaz.
 */
export function nextFlightText(html: string): string {
  let out = "";
  for (const m of html.matchAll(/self\.__next_f\.push\((\[[\s\S]*?\])\)<\/script>/g)) {
    try {
      const chunk = JSON.parse(m[1]);
      if (Array.isArray(chunk) && typeof chunk[1] === "string") out += chunk[1];
    } catch {
      // bozuk parça: atla
    }
  }
  return out;
}

/**
 * Metinde `key` ("\"sales\":" gibi) ardından gelen ilk JSON nesnesini/dizisini çözer. Eşleşme çözülemezse sonraki
 * eşleşmeye geçer; `accept` verilirse yalnızca onu sağlayan değer döner. Bulunamazsa undefined.
 */
export function jsonValueAfter<T = unknown>(text: string, key: string, accept?: (value: any) => boolean): T | undefined {
  let at = text.indexOf(key);
  while (at >= 0) {
    let start = at + key.length;
    while (text[start] === " ") start++;
    if (text[start] === "{" || text[start] === "[") {
      const end = jsonValueEnd(text, start);
      if (end > start) {
        try {
          const value = JSON.parse(text.slice(start, end + 1));
          if (!accept || accept(value)) return value as T;
        } catch {
          // bu eşleşme JSON değil: sonrakine bak
        }
      }
    }
    at = text.indexOf(key, at + key.length);
  }
  return undefined;
}
