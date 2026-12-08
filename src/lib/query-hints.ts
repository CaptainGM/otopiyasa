/**
 * Durum-marka-model-yıl indeksi (Car şemasında tanımlı). Marka süzgeçli sorgularda Mongo'nun önbelleğe aldığı plan ara ara tarih ya da
 * güncelleme sıralama indeksine kayıyor ve bütün ilanları tarıyor; aynı sorgu bir çağrıda 0,15 sn, ötekinde 0,7-4,6 sn sürüyordu
 * (8 Ara 2026 ölçümleri: Skywell sayımı 4,6 sn → 0,12; Skywell model listesi 4,0 → 0,10; Megane eğitim satırları 0,67 → 0,15).
 * Bu ipucuyla yalnızca markanın anahtarları gezilir, okunan belge eşleşme kadar olur. Yalnızca marka süzgeci varken kullanılmalı:
 * markasız sorguda indeksin tamamı gezilir.
 */
export const BRAND_MODEL_INDEX = { status: 1, brand: 1, model: 1, year: 1 } as const;
