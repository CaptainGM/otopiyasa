/**
 * Üstten görünüşlü araç çiziminin parçaları: hasar şeması (components/CarPanelMap.tsx), tahmin formundaki parça seçici ve mobil
 * uygulama (mobile/lib/widgets/car_panel_map.dart) aynı yolları kullanır. Yollar yalnız mutlak M, L, C ve Z komutu içerir ki
 * mobildeki küçük okuyucu da çizebilsin; iki dosyanın aynı kaldığını car-panels.test.ts denetler.
 *
 * Koordinatlar 340 × 420'lik alanda, aracın ekseni x = 170. Sağ taraf ayrı yazılmaz: sol parçanın eksene göre aynasıdır.
 */

export const CAR_AXIS = 170;

export type PanelId =
  | "on_tampon"
  | "kaput"
  | "tavan"
  | "bagaj"
  | "arka_tampon"
  | "sol_on_camurluk"
  | "sol_on_kapi"
  | "sol_arka_kapi"
  | "sol_arka_camurluk"
  | "sol_ayna"
  | "sag_on_camurluk"
  | "sag_on_kapi"
  | "sag_arka_kapi"
  | "sag_arka_camurluk"
  | "sag_ayna";

export interface CarPanel {
  id: PanelId;
  path: string;
  /** Etiket çizgisinin parçadaki ucu. */
  pin: { x: number; y: number };
}

/** Eksen üstündeki parçalar. */
const CENTER: CarPanel[] = [
  {
    id: "on_tampon",
    path: "M170 60 C150 60 134 63 127 71 C125 73.4 123.8 76 123 79 C128 77.4 134 77.8 140 80 C146 75 156 73 170 73 C184 73 194 75 200 80 C206 77.8 212 77.4 217 79 C216.2 76 215 73.4 213 71 C206 63 190 60 170 60 Z",
    pin: { x: 170, y: 66.5 },
  },
  {
    id: "kaput",
    path: "M170 75.5 C156 75.5 147 77.4 141.6 82.4 C139.4 97 138.4 112 138.4 125.6 C138.4 128.8 139.4 130.2 142 129.4 C150 127 160 126 170 126 C180 126 190 127 198 129.4 C200.6 130.2 201.6 128.8 201.6 125.6 C201.6 112 200.6 97 198.4 82.4 C193 77.4 184 75.5 170 75.5 Z",
    pin: { x: 170, y: 102 },
  },
  {
    id: "tavan",
    path: "M170 161 C163 161 156.5 161.4 151.5 162 C149.5 162.3 148.5 163.5 148.5 165.5 L148.5 236 C148.5 238 149.5 239 151.5 239.3 C157 240.2 163 240.5 170 240.5 C177 240.5 183 240.2 188.5 239.3 C190.5 239 191.5 238 191.5 236 L191.5 165.5 C191.5 163.5 190.5 162.3 188.5 162 C183.5 161.4 177 161 170 161 Z",
    pin: { x: 170, y: 200 },
  },
  {
    id: "bagaj",
    path: "M170 266 C160 266 151.5 265.4 144.5 264 C142.8 263.7 142 264.5 142 266.3 C141.6 284 141.8 302 143 320 C143.3 323 144.5 324.5 147 325 C154 326.5 162 327 170 327 C178 327 186 326.5 193 325 C195.5 324.5 196.7 323 197 320 C198.2 302 198.4 284 198 266.3 C198 264.5 197.2 263.7 195.5 264 C188.5 265.4 180 266 170 266 Z",
    pin: { x: 170, y: 298 },
  },
  {
    id: "arka_tampon",
    path: "M170 329.5 C160 329.5 151 329 144 327.4 C138 330.6 129 330.6 123.4 326.6 C125 334 129 339 136 341.5 C146 345 158 346 170 346 C182 346 194 345 204 341.5 C211 339 215 334 216.6 326.6 C211 330.6 202 330.6 196 327.4 C189 329 180 329.5 170 329.5 Z",
    pin: { x: 170, y: 338 },
  },
];

/** Sol taraf; "sol_" kimlikleri sağda "sag_" olur. */
const LEFT: CarPanel[] = [
  {
    id: "sol_on_camurluk",
    path: "M139.2 82.6 C132 79.6 125.4 80.6 122.8 86 C119.4 96 117.8 110 117 124 L116.4 144.6 C116.4 146.4 117.4 147 119 147 L133 147 C134.6 147 135.3 146.2 135.4 144.6 L136 131 C135.6 114 137 97 139.2 82.6 Z",
    pin: { x: 127, y: 112 },
  },
  {
    id: "sol_on_kapi",
    path: "M119 149.5 L133.6 149.5 C135.3 149.5 136 150.4 135.9 152 C135.3 167 135.3 182 135.8 196 C135.9 197.6 135 198.5 133.5 198.5 L118.5 198.5 C117 198.5 116.2 197.6 116.2 196 L116.4 152 C116.4 150.4 117.4 149.5 119 149.5 Z",
    pin: { x: 126, y: 176 },
  },
  {
    id: "sol_arka_kapi",
    path: "M118.5 201 L133.5 201 C135 201 135.9 202 135.9 203.5 C136 216 136.3 229 137 240.6 C137.2 244 136.4 246.4 134.4 248.6 C131.8 251.4 128 252 124 252 L118.8 252 C117.2 252 116.4 251 116.4 249.5 L116.2 203.5 C116.2 202 117 201 118.5 201 Z",
    pin: { x: 126, y: 226 },
  },
  {
    id: "sol_arka_camurluk",
    path: "M119 254.5 L125 254.5 C130 254.3 134.4 253 137.4 249 C138.6 256 139.4 262 139.6 268 C139 286 139.2 304 140.6 322 C135.4 325.4 128 325.2 122.8 321.4 C120.4 312 118 296 117 280 L116.8 257 C116.8 255.3 117.6 254.5 119 254.5 Z",
    pin: { x: 128, y: 288 },
  },
  {
    id: "sol_ayna",
    path: "M115.6 152 C110 148.4 103.6 149.6 102.8 154.2 C102.2 158.4 106 160.8 111 159.8 C113.8 159.2 115.4 157.8 115.6 156 Z",
    pin: { x: 109, y: 155 },
  },
];

/** Yoldaki x değerlerini araç eksenine göre çevirir (yalnız M, L, C, Z ve boşlukla ayrılmış sayılar). */
export function mirrorPath(path: string): string {
  let isX = true;
  return path
    .split(/(?<=[MLCZ])|\s+/)
    .filter(Boolean)
    .map((token) => {
      if (/^[MLCZ]$/.test(token)) {
        isX = true;
        return token;
      }
      const value = isX ? Math.round((CAR_AXIS * 2 - Number(token)) * 100) / 100 : Number(token);
      isX = !isX;
      return String(value);
    })
    .join(" ");
}

export const CAR_PANELS: CarPanel[] = [
  ...CENTER,
  ...LEFT,
  ...LEFT.map((panel) => ({
    id: panel.id.replace("sol_", "sag_") as PanelId,
    path: mirrorPath(panel.path),
    pin: { x: CAR_AXIS * 2 - panel.pin.x, y: panel.pin.y },
  })),
];

/** Süs: gövde zemini, camlar, farlar, stoplar, kaput çizgileri ve tekerlekler. Hasar bilgisi taşımaz. */
export const CAR_BODY =
  "M170 58.5 C149 58.5 132.6 61.8 125.8 70 C119.4 78 117.2 92 116 106 C115 120 114.8 132 114.8 146 L114.8 262 C114.8 280 116 296 118 310 C120.4 327 125 337.4 135.4 342.8 C145.6 346.6 158 347.5 170 347.5 C182 347.5 194.4 346.6 204.6 342.8 C215 337.4 219.6 327 222 310 C224 296 225.2 280 225.2 262 L225.2 146 C225.2 132 225 120 224 106 C222.8 92 220.6 78 214.2 70 C207.4 61.8 191 58.5 170 58.5 Z";

const LEFT_GLASS = [
  "M139 134 C137.8 155 137.8 178 138.2 198 L146 198 L146 163 C146 161 145.7 160 145 158 Z",
  "M138.3 201 C138.5 216 139 232 140.5 250 L145.2 243 C145.8 241.5 146 240 146 238 L146 201 Z",
];

export const CAR_GLASS: string[] = [
  "M170 128.5 C160 128.5 150.5 129.5 143 132 C141 132.7 140.4 134 141 136 L147.6 156.5 C148.3 158.6 149.6 159.3 151.6 159 C157 158.2 163 158 170 158 C177 158 183 158.2 188.4 159 C190.4 159.3 191.7 158.6 192.4 156.5 L199 136 C199.6 134 199 132.7 197 132 C189.5 129.5 180 128.5 170 128.5 Z",
  "M170 243 C163 243 157 242.7 151.5 242 C149.6 241.8 148.4 242.5 147.7 244.3 L143 257 C142.2 259.3 143 260.8 145.2 261.3 C153 263 161 263.6 170 263.6 C179 263.6 187 263 194.8 261.3 C197 260.8 197.8 259.3 197 257 L192.3 244.3 C191.6 242.5 190.4 241.8 188.5 242 C183 242.7 177 243 170 243 Z",
  ...LEFT_GLASS,
  ...LEFT_GLASS.map(mirrorPath),
];

const LEFT_HEADLIGHT = "M123.6 84.6 C124.6 80.6 130 79.4 138.4 82 C135.6 84.6 132 86.4 128.6 90.6 C126.6 92.6 122.8 89.6 123.6 84.6 Z";
const LEFT_TAILLIGHT = "M121.6 314 C125.6 318.6 133 320 140.2 317.4 L140.6 322 C135.4 325.4 128 325.2 122.8 321.4 Z";

export const CAR_HEADLIGHTS = [LEFT_HEADLIGHT, mirrorPath(LEFT_HEADLIGHT)];
export const CAR_TAILLIGHTS = [LEFT_TAILLIGHT, mirrorPath(LEFT_TAILLIGHT)];

/** Kaput ve bagajdaki ince kıvrım çizgileri. */
const LEFT_CREASES = ["M152 80 C149.6 94 149 110 149.6 124", "M150.6 268 C150 286 150.4 304 152 322", "M155 166 L155 235"];
export const CAR_CREASES = [...LEFT_CREASES, ...LEFT_CREASES.map(mirrorPath)];

/** Tekerlekler: x, y, genişlik, yükseklik. */
export const CAR_WHEELS: Array<[number, number, number, number]> = [
  [111.5, 94, 9, 33],
  [219.5, 94, 9, 33],
  [111.5, 271, 9, 33],
  [219.5, 271, 9, 33],
];

export type PanelState = "orijinal" | "lokal" | "boyali" | "degisen";

/** Durum renkleri: hasar şeması, parça seçici ve mobil uygulamada aynı (bkz. mobile/lib/widgets/car_panel_map.dart). */
export const PANEL_TONE: Record<Exclude<PanelState, "orijinal">, string> = {
  degisen: "#f4506a",
  boyali: "#f5a524",
  lokal: "#4cb8f5",
};

export const PANEL_STATE_LABEL: Record<PanelState, string> = {
  orijinal: "Orijinal",
  lokal: "Lokal boyalı",
  boyali: "Boyalı",
  degisen: "Değişen",
};

/** Kaynak şemasındaki ve açıklamadan okunan durum adları. Tanınmayan durum ("Belirtilmemiş") null. */
export function panelStateOf(state: string): PanelState | null {
  const s = state.toLocaleLowerCase("tr-TR");
  if (/lokal/.test(s)) return "lokal";
  if (/boya/.test(s)) return "boyali";
  if (/değiş|degis/.test(s)) return "degisen";
  if (/or(ij|j|i)inal/.test(s)) return "orijinal";
  return null;
}

/**
 * Kaynaktaki parça adından şemadaki parça ("Arka Kaput" ve "Bagaj Kaputu" bagajdır, "Motor Kaputu" ön kaput). Yeri bilinmeyen ad
 * (marşpiyel, direk, yanı yazılmamış çamurluk) null döner: tahminle bir yere konmaz, şemanın altında ayrıca yazılır.
 */
export function panelIdOf(name: string): PanelId | null {
  const n = name.toLocaleLowerCase("tr-TR");
  const side = /sağ|sag\b/.test(n) ? "sag" : /sol/.test(n) ? "sol" : null;
  const rear = /arka|arkı/.test(n);
  const front = /ön/.test(n);
  if (/tampon/.test(n)) return rear ? "arka_tampon" : front ? "on_tampon" : null;
  if (/bagaj/.test(n)) return "bagaj";
  if (/kaput/.test(n)) return rear ? "bagaj" : "kaput";
  if (/tavan/.test(n)) return "tavan";
  if (!side) return null;
  if (/ayna/.test(n)) return `${side}_ayna`;
  if (!rear && !front) return null;
  const end = rear ? "arka" : "on";
  if (/çamurluk|camurluk/.test(n)) return `${side}_${end}_camurluk`;
  if (/kapı|kapi/.test(n)) return `${side}_${end}_kapi`;
  return null;
}

export interface SideLabel<T> {
  item: T;
  side: "left" | "right";
  y: number;
}

/**
 * Şemadaki işaretli parçaların etiketlerini iki yana dağıtır: sol parçalar sola, sağ parçalar sağa, ortadakiler (kaput, tavan,
 * bagaj, tamponlar) kalabalık olmayan yana. Her etiket parçasının hizasında durmaya çalışır; komşular arasında en az `gap` kalır.
 */
export function layoutSideLabels<T extends { id: PanelId }>(
  items: T[],
  { top, bottom, gap }: { top: number; bottom: number; gap: number }
): SideLabel<T>[] {
  const pinY = (id: PanelId) => CAR_PANELS.find((p) => p.id === id)!.pin.y;
  const left = items.filter((i) => i.id.startsWith("sol_"));
  const right = items.filter((i) => i.id.startsWith("sag_"));
  const center = items.filter((i) => !/^s(ol|ag)_/.test(i.id)).sort((a, b) => pinY(a.id) - pinY(b.id));
  for (const item of center) (right.length <= left.length ? right : left).push(item);

  return (["left", "right"] as const).flatMap((side) => {
    const column = (side === "left" ? left : right).sort((a, b) => pinY(a.id) - pinY(b.id));
    if (column.length === 0) return [];
    const step = column.length > 1 ? Math.min(gap, (bottom - top) / (column.length - 1)) : 0;
    const ys = column.map((i) => Math.min(bottom, Math.max(top, pinY(i.id))));
    for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + step);
    // Alttan taşan sütun yukarı itilir.
    ys[ys.length - 1] = Math.min(ys[ys.length - 1], bottom);
    for (let i = ys.length - 2; i >= 0; i--) ys[i] = Math.min(ys[i], ys[i + 1] - step);
    return column.map((item, i) => ({ item, side, y: ys[i] }));
  });
}

/**
 * İşaretli parça sayısına göre etiket alanı: bir sütunda beşten çok etiket varsa görünen alan aşağı ve yukarı uzar, araç aynı
 * boyda kalır; böylece telefonda iki satırlık adlar üst üste binmez.
 */
export function fitSideLabels<T extends { id: PanelId }>(items: T[]): { labels: SideLabel<T>[]; viewTop: number; viewHeight: number } {
  const GAP = 60;
  const MIDDLE = 203;
  const spread = (span: number) => layoutSideLabels(items, { top: MIDDLE - span / 2, bottom: MIDDLE + span / 2, gap: GAP });
  const first = spread(258);
  const column = Math.max(0, ...(["left", "right"] as const).map((side) => first.filter((l) => l.side === side).length));
  const span = Math.max(258, (column - 1) * GAP);
  return { labels: spread(span), viewTop: MIDDLE - span / 2 - 28, viewHeight: span + 56 };
}

/** Etiketten parçaya giden yumuşak eğri (yatay çıkar, yatay varır). */
export function leaderPath(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const r = (n: number) => Math.round(n * 10) / 10;
  const bend = (to.x - from.x) * 0.55;
  return `M${r(from.x)} ${r(from.y)} C${r(from.x + bend)} ${r(from.y)} ${r(to.x - bend)} ${r(to.y)} ${r(to.x)} ${r(to.y)}`;
}
