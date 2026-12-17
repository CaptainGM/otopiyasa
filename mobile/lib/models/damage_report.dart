// "Boya / değişen" özetini ayrıştırır — web'deki lib/damage-report.ts'in
// birebir Dart karşılığı. Kaynak site parça adı değil SAYI veriyor
// ("1 değişen, 3 boyalı" gibi), o yüzden burada da aynı kalıp aranıyor.

import 'package:otopiyasa/utils/tr_text.dart';

enum DamageLevel { original, light, moderate, heavy, unknown }

class DamageReport {
  const DamageReport({
    required this.changed,
    required this.painted,
    required this.localPainted,
    required this.allOriginal,
    required this.unknown,
    required this.affected,
    required this.level,
    required this.summary,
  });

  final int changed;
  final int painted;
  final int localPainted;
  final bool allOriginal;
  final bool unknown;
  final int affected;
  final DamageLevel level;
  final String summary;
}

/// Kurumsal kaynakların "temiz" yazımları: "Boya/değişen yok", "Boyasız", "tüm parçalar orijinal".
final _cleanPaint = RegExp(r'boya\s*/\s*değişen\s+yok|değişen\s+yok|boyasız|boyasiz|değişensiz|degisensiz|tüm\s+parçalar\s+or[ji]inal');

int _countOf(String text, String labelPattern) {
  final match = RegExp('(\\d+)\\s*$labelPattern', caseSensitive: false).firstMatch(text);
  if (match == null) return 0;
  return int.tryParse(match.group(1) ?? '') ?? 0;
}

const _empty = DamageReport(
  changed: 0,
  painted: 0,
  localPainted: 0,
  allOriginal: false,
  unknown: true,
  affected: 0,
  level: DamageLevel.unknown,
  summary: 'Boya/değişen bilgisi belirtilmemiş.',
);

DamageReport parseDamageReport(String? raw) {
  final text = (raw ?? '').trim();
  final lower = text.toLowerCase();

  if (text.isEmpty || lower.contains('belirtilmemiş')) return _empty;

  if (RegExp(r'tamamı\s+or[ji]inal').hasMatch(lower)) {
    return const DamageReport(
      changed: 0,
      painted: 0,
      localPainted: 0,
      allOriginal: true,
      unknown: false,
      affected: 0,
      level: DamageLevel.original,
      summary: 'Aracın tamamı orijinal — boyalı ya da değişen parça yok.',
    );
  }

  if (RegExp(r'tamamı\s+boyalı').hasMatch(lower)) {
    return const DamageReport(
      changed: 0,
      painted: 0,
      localPainted: 0,
      allOriginal: false,
      unknown: false,
      affected: 0,
      level: DamageLevel.heavy,
      summary: 'Aracın tamamı boyalı.',
    );
  }

  // ÖNEMLİ: "lokal boyalı" ifadesi "boyalı" kalıbını da içeriyor — önce
  // lokali ayıklayıp metinden çıkarıyoruz, yoksa aynı parça iki kez sayılır.
  final localPainted = _countOf(lower, r'lokal\s+boyalı');
  final withoutLocal = lower.replaceAll(RegExp(r'\d+\s*lokal\s+boyalı'), '');
  final painted = _countOf(withoutLocal, r'boyalı');
  final changed = _countOf(lower, r'değişen');

  final affected = changed + painted + localPainted;
  if (affected == 0 && _cleanPaint.hasMatch(lower)) {
    return const DamageReport(
      changed: 0,
      painted: 0,
      localPainted: 0,
      allOriginal: true,
      unknown: false,
      affected: 0,
      level: DamageLevel.original,
      summary: 'Aracın tamamı orijinal — boyalı ya da değişen parça yok.',
    );
  }
  if (affected == 0) return _empty;

  final score = changed * 3 + painted * 2 + localPainted;
  final level = score >= 12 ? DamageLevel.heavy : (score >= 5 ? DamageLevel.moderate : DamageLevel.light);

  final parts = <String>[];
  if (changed > 0) parts.add('$changed değişen');
  if (painted > 0) parts.add('$painted boyalı');
  if (localPainted > 0) parts.add('$localPainted lokal boyalı');

  return DamageReport(
    changed: changed,
    painted: painted,
    localPainted: localPainted,
    allOriginal: false,
    unknown: false,
    affected: affected,
    level: level,
    summary: '${parts.join(", ")} parça bildirilmiş.',
  );
}

/// Hasar işareti tramer kaydı anlamına gelen kurumsal kaynaklar (web: TRAMER_FLAG_SOURCES).
const tramerFlagSources = {'carvak', 'otomerkezi', 'otokoc', 'vavacars'};

/// Hasar kaydının ekrandaki adı — web'deki damageRecordLabel ile aynı: anlamı kaynağa göre değişir. Kayıt yoksa boş.
String damageRecordLabel(bool damageFlag, String sourceSite) {
  if (!damageFlag) return '';
  final heavy = !tramerFlagSources.contains(sourceSite);
  if (heavy && sourceSite != 'user') return 'Ağır hasar kaydı';
  if (heavy) return 'Hasar kaydı (tramer ya da ağır hasar)';
  return 'Hasar kaydı (tramer)';
}

/// Karşılaştırma satırı için kısa boya/değişen özeti ("2 boyalı, 1 değişen").
String paintSummaryText(String? paintChange) {
  final r = parseDamageReport(paintChange);
  if (r.unknown) return 'Belirtilmemiş';
  if (r.allOriginal) return 'Tamamı orijinal';
  final parts = <String>[
    if (r.changed > 0) '${r.changed} değişen',
    if (r.painted > 0) '${r.painted} boyalı',
    if (r.localPainted > 0) '${r.localPainted} lokal boyalı',
  ];
  return parts.isEmpty ? 'Boya/değişen var (adet yazmıyor)' : parts.join(', ');
}

String damageLevelLabel(DamageLevel level) {
  switch (level) {
    case DamageLevel.original:
      return 'Tamamı orijinal';
    case DamageLevel.light:
      return 'Az sayıda işlem';
    case DamageLevel.moderate:
      return 'Orta düzeyde işlem';
    case DamageLevel.heavy:
      return 'Yoğun işlem görmüş';
    case DamageLevel.unknown:
      return 'Bilgi yok';
  }
}

/// Şemadaki bir parçanın durumu.
enum PanelState {
  orijinal('Orijinal'),
  lokal('Lokal boyalı'),
  boyali('Boyalı'),
  degisen('Değişen');

  const PanelState(this.label);

  final String label;
}

/// Kaynak şemasındaki ve açıklamadan okunan durum adları (web: panelStateOf). Tanınmayan durum ("Belirtilmemiş") null.
PanelState? panelStateOf(String state) {
  final s = trLower(state);
  if (s.contains('lokal')) return PanelState.lokal;
  if (s.contains('boya')) return PanelState.boyali;
  if (s.contains('değiş') || s.contains('degis')) return PanelState.degisen;
  if (RegExp('or(ij|j|i)inal').hasMatch(s)) return PanelState.orijinal;
  return null;
}

/// Kaynaktaki parça adından şemadaki parça (web: panelIdOf): "Arka Kaput" ve "Bagaj Kaputu" bagajdır, "Motor Kaputu" ön kaput.
/// Yeri bilinmeyen ad (marşpiyel, direk, yanı yazılmamış çamurluk) null döner: tahminle bir yere konmaz, şemanın altında yazılır.
String? panelIdOf(String name) {
  final n = trLower(name);
  final side = RegExp(r'sağ|sag\b').hasMatch(n) ? 'sag' : (n.contains('sol') ? 'sol' : null);
  final rear = n.contains('arka') || n.contains('arkı');
  final front = n.contains('ön');
  if (n.contains('tampon')) return rear ? 'arka_tampon' : (front ? 'on_tampon' : null);
  if (n.contains('bagaj')) return 'bagaj';
  if (n.contains('kaput')) return rear ? 'bagaj' : 'kaput';
  if (n.contains('tavan')) return 'tavan';
  if (side == null) return null;
  if (n.contains('ayna')) return '${side}_ayna';
  if (!rear && !front) return null;
  final end = rear ? 'arka' : 'on';
  if (n.contains('çamurluk') || n.contains('camurluk')) return '${side}_${end}_camurluk';
  if (n.contains('kapı') || n.contains('kapi')) return '${side}_${end}_kapi';
  return null;
}
