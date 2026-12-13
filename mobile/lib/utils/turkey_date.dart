/// Türkiye günü yardımcıları. Sunucu günleri Türkiye saatine göre (UTC+3, yaz saati uygulanmıyor) "GG.AA.YYYY"
/// yazar; telefonun saat dilimi farklı olsa da "bugün" ve "dün" sunucudakiyle aynı güne düşsün diye cihaz saati
/// (DateTime.now / toLocal) yerine bunlar kullanılır.
library;

const Duration _turkeyOffset = Duration(hours: 3);

/// Şu anın Türkiye saatindeki karşılığı. Dönen değerin yıl/ay/gün/saat alanları Türkiye'deki duvar saatidir.
DateTime turkeyNow([DateTime? now]) => (now ?? DateTime.now()).toUtc().add(_turkeyOffset);

String _two(int n) => n.toString().padLeft(2, '0');

/// Takvim gününü (yıl/ay/gün alanlarını) "GG.AA.YYYY" yazar.
String formatTrDay(DateTime day) => '${_two(day.day)}.${_two(day.month)}.${day.year}';

/// Bir anın Türkiye günü: 12.12.2026 23:30 UTC → "13.12.2026".
String turkeyDayOf(DateTime moment) => formatTrDay(turkeyNow(moment));

/// ISO zaman metninin Türkiye günü; okunamazsa null.
String? turkeyDayOfIso(String? iso) {
  if (iso == null || iso.isEmpty) return null;
  final parsed = DateTime.tryParse(iso);
  return parsed == null ? null : turkeyDayOf(parsed);
}

/// Bir anın Türkiye saatiyle "GG.AA.YYYY SS:DD" yazımı.
String turkeyDateTimeOf(DateTime moment) {
  final t = turkeyNow(moment);
  return '${formatTrDay(t)} ${_two(t.hour)}:${_two(t.minute)}';
}

String turkeyToday([DateTime? now]) => formatTrDay(turkeyNow(now));

String turkeyDaysAgo(int days, [DateTime? now]) => formatTrDay(turkeyNow(now).subtract(Duration(days: days)));

final RegExp _trDay = RegExp(r'^(\d{2})\.(\d{2})\.(\d{4})$');

/// "13.12.2026" → DateTime(2026, 12, 13) (yalnızca takvim günü); biçim bozuksa null.
DateTime? parseTrDay(String? value) {
  final match = _trDay.firstMatch(value ?? '');
  if (match == null) return null;
  final day = int.parse(match.group(1)!);
  final month = int.parse(match.group(2)!);
  final year = int.parse(match.group(3)!);
  final date = DateTime(year, month, day);
  // 31.02.2026 gibi taşan tarihler DateTime'da sonraki aya kayar; onları geçersiz say.
  if (date.day != day || date.month != month) return null;
  return date;
}

/// Türkiye'deki bugünün takvim günü (tarih seçicinin son günü olarak).
DateTime turkeyTodayDate([DateTime? now]) {
  final t = turkeyNow(now);
  return DateTime(t.year, t.month, t.day);
}

const List<String> trWeekdays = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

/// "12.10.2026" → "Pazartesi"; biçim bozuksa boş metin.
String trWeekdayOf(String day) {
  final date = parseTrDay(day);
  return date == null ? '' : trWeekdays[date.weekday - 1];
}

/// "13.12.2026" → "13.12" (yer dar olduğunda yıl yazılmaz).
String shortTrDay(String day) => day.length >= 5 ? day.substring(0, 5) : day;
