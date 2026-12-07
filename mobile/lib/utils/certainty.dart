/// KESİNLİK GÖSTERİMİ — web'deki src/lib/certainty.ts'in mobil karşılığı (aynı kurallar).
///
/// Kesin (düz yazılır): ilanın kendi değeri; sürüm adından ya da aynı marka/model/motor ilanlarından doldurulmuş değer
/// (aynı paketteki araç aynı araçtır); marka resmi teknik verisi; yasal zorunluluk ('mevzuat').
/// Tahmin ("~"): katalog ve türetilmiş teknik veri, aynı paketteki ilanların donanım payı, paket adı/dönem kuralı, AI tahmini.
/// Kaynak beygiri aralık verdiyse aralık yazılır ("101–125 HP"): tam sayı uydurulmaz.
library;

/// Teknik veri değeri kesin mi? [fieldSource] alan bazında kaynaktır ('listing' | 'equivalent' | 'web' | 'catalog' |
/// 'derived'); eski sunucu yanıtında yoksa bloğun kaynağına ([specSource]) bakılır.
bool isCertainSpecSource(String? fieldSource, String? specSource) {
  if (fieldSource != null && fieldSource.isNotEmpty) {
    return fieldSource == 'listing' || fieldSource == 'equivalent' || fieldSource == 'web';
  }
  return specSource == 'web' || specSource == 'listing';
}

/// Donanım dayanağı kesin mi: ilanın kendi metni ya da yasal zorunluluk. Dayanağı olmayan eski yanıt düz gösterilir.
bool isCertainEquipmentSource(String? source) => source == null || source == 'ilan' || source == 'mevzuat';

/// Eski kayıtlarda motor gücü aralığın alt sınırı olarak saklanmış olabilir ("101 - 125 HP" → 101); aralıklar 25'er beygirlik.
bool _isLowerBoundHp(int hp) => hp >= 51 && hp <= 576 && hp % 25 == 1;

/// Beygir aralığı: kaynağın açık aralığı ya da eski kayıttaki alt sınırdan çıkarılan. Tam değerde null.
List<int>? horsepowerRangeOf({required String sourceSite, int? horsepower, List<int>? horsepowerRange}) {
  final r = horsepowerRange;
  if (r != null && r.length == 2 && r[0] >= 0 && r[1] > 0 && r[1] >= r[0]) return [r[0], r[1]];
  if (sourceSite == 'arabam' && horsepower != null && _isLowerBoundHp(horsepower)) return [horsepower, horsepower + 24];
  return null;
}

/// Ekrandaki beygir: tam değer "110 HP", kaynağın aralığı "101–125 HP" / "50 HP'ye kadar"; bilinmiyorsa null.
/// Sürüm adından ya da eşdeğer ilanlardan doldurulmuş değer ([horsepowerFilled]) tam sayıdır, aralık yazılmaz.
String? horsepowerText({
  required String sourceSite,
  int? horsepower,
  List<int>? horsepowerRange,
  bool horsepowerFilled = false,
}) {
  final hp = horsepower;
  if (hp == null || hp <= 0) return null;
  if (!horsepowerFilled) {
    final range = horsepowerRangeOf(sourceSite: sourceSite, horsepower: hp, horsepowerRange: horsepowerRange);
    if (range != null) return range[0] > 0 ? '${range[0]}–${range[1]} HP' : "${range[1]} HP'ye kadar";
  }
  return '$hp HP';
}
