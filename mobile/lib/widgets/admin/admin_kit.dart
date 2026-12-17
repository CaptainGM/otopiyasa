import 'dart:async';

import 'package:flutter/material.dart';
import 'package:otopiyasa/screens/detail_screen.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/listing_image.dart';

/// Yönetim ekranlarının ortak parçaları (web panelindeki components/admin/ui.tsx'in karşılığı): ekran iskeleti, kart,
/// çerçevesiz sayaçlar, durum hapı, seçim dizisi, gün süzgeci, ilan satırı, günlük kutusu. Bütün bölümler bunları kullanır ki
/// panel tek elden çıkmış görünsün; renkler temadan gelir.

// ---------------------------------------------------------------------------
// Ortak yardımcılar
// ---------------------------------------------------------------------------

/// Kaynak kodlarının ekranda görünen adları (web paneliyle aynı).
const _sourceNames = <String, String>{
  'arabam': 'Arabam',
  'otokoc': 'Otokoç',
  'dod': 'DOD',
  'otoplus': 'Otoplus',
  'otomerkezi': 'Otomerkezi',
  'carvak': 'Carvak',
  'vavacars': 'VavaCars',
  'ikinciyeni': 'İkinciyeni',
  'user': 'Üye ilanı',
  'arabam-sitemap': 'Arabam site haritası',
  'all': 'Bütün kaynaklar',
};

/// Süzgeçlerde gösterilen kaynaklar (en çok ilanlı olan önce).
const adminSourceKeys = ['arabam', 'otokoc', 'vavacars', 'otoplus', 'dod', 'carvak', 'otomerkezi', 'ikinciyeni'];

String adminSourceName(Object? key) => _sourceNames[key] ?? key?.toString() ?? '';

int adminInt(Object? v) => (v as num?)?.toInt() ?? 0;

List<Map<String, dynamic>> adminMaps(Object? v) => (v as List<dynamic>? ?? const []).whereType<Map<String, dynamic>>().toList();

String adminError(Object error) => error.toString().replaceFirst('Exception: ', '');

// Ok (→) ve nokta (●) işaretleri metnin parçası; onlara dokunulmaz.
final _emoji = RegExp('[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{2B50}\u{FE0F}\u{200D}]', unicode: true);

/// Motorun ve bekçinin yazdığı metinlerdeki emojileri atar (simgeyi biz koyarız).
String adminPlain(Object? text) => (text?.toString() ?? '').replaceAll(_emoji, '').replaceAll(RegExp(r'\s{2,}'), ' ').trim();

/// Türkçe binlik ayırıcılı sayı: 41539 → "41.539".
String adminNumber(num value) {
  final digits = value.round().abs().toString();
  final buffer = StringBuffer(value < 0 ? '-' : '');
  for (var i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 == 0) buffer.write('.');
    buffer.write(digits[i]);
  }
  return buffer.toString();
}

String adminPrice(Object? value) => value is num ? '${adminNumber(value)} TL' : '—';

/// "18 bakılma · 8 saat önce" gibi bilgi satırı. Kısa parçanın içi bölünmez ("18" ile "bakılma" ayrı satıra düşmez); boş
/// parçalar atlanır.
String adminMeta(Iterable<String> parts, {String separator = ' · '}) =>
    parts.where((part) => part.isNotEmpty).map((part) => part.length <= 22 ? part.replaceAll(' ', '\u00A0') : part).join(separator);

/// Çalışma süresi: 45 sn, 12 dk, 3 sa 20 dk (sıfırsa tire).
String adminDuration(num seconds) {
  if (seconds <= 0) return '—';
  if (seconds < 60) return '${seconds.round()} sn';
  final minutes = (seconds / 60).round();
  if (minutes < 60) return '$minutes dk';
  final rest = minutes % 60;
  return rest == 0 ? '${minutes ~/ 60} sa' : '${minutes ~/ 60} sa $rest dk';
}

/// "13.12.2026" → Bugün, Dün ya da "13.12 Pazar".
String adminDayLabel(String day) {
  if (day == turkeyToday()) return 'Bugün';
  if (day == turkeyDaysAgo(1)) return 'Dün';
  final weekday = trWeekdayOf(day);
  return weekday.isEmpty ? day : '${shortTrDay(day)} $weekday';
}

/// Ekran açıkken belirli aralıkla yenileme. Uygulama arka plandayken ya da üstte başka bir ekran varken istek atılmaz
/// (sunucu çağrı sınırı); ekran kapanınca [cancel] ile durur.
class AdminPoll {
  AdminPoll(this._state, Duration every, Future<void> Function() job) {
    _timer = Timer.periodic(every, (_) {
      if (!_state.mounted || WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed) return;
      if (ModalRoute.of(_state.context)?.isCurrent == false) return;
      job();
    });
  }

  final State _state;
  late final Timer _timer;

  void cancel() => _timer.cancel();
}

// ---------------------------------------------------------------------------
// Renk
// ---------------------------------------------------------------------------

/// Durumun anlamı; rengi temadan gelir.
enum AdminLevel { ok, bad, warn, info, mute }

/// Panelin veri renkleri: + yeni (yeşil), − arşive giden (kırmızı), ~ güncellenen (sarı), bilgi (mavi).
class AdminTone {
  const AdminTone._(this.plus, this.minus, this.updated, this.info, this.mute);

  final Color plus;
  final Color minus;
  final Color updated;
  final Color info;
  final Color mute;

  static AdminTone of(BuildContext context) {
    final c = AppColors.of(context);
    final dark = Theme.of(context).brightness == Brightness.dark;
    return AdminTone._(c.cheap, c.pricey, dark ? const Color(0xFFFACC15) : const Color(0xFFA16207), c.fair, c.muted);
  }

  Color level(AdminLevel level) => switch (level) {
        AdminLevel.ok => plus,
        AdminLevel.bad => minus,
        AdminLevel.warn => updated,
        AdminLevel.info => info,
        AdminLevel.mute => mute,
      };
}

/// Vurgu renginin metin olarak okunur hâli (açık temada amber beyaz zeminde silik kalıyor).
Color adminAccentText(BuildContext context) => AppColors.of(context).accentText;

// ---------------------------------------------------------------------------
// Ekran iskeleti
// ---------------------------------------------------------------------------

/// Bir yönetim bölümünün ekranı: başlık, altında tek cümlelik açıklama, kartlar. Aşağı çekince [onRefresh] çalışır.
class AdminPage extends StatelessWidget {
  const AdminPage({super.key, required this.title, this.note, required this.onRefresh, required this.children, this.actions, this.controller});

  final String title;
  final String? note;
  final Future<void> Function() onRefresh;
  final List<Widget> children;
  final List<Widget>? actions;
  final ScrollController? controller;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Scaffold(
      appBar: AppBar(titleSpacing: 0, title: Text(title), actions: actions),
      body: RefreshIndicator(
        onRefresh: onRefresh,
        child: ListView(
          controller: controller,
          physics: const AlwaysScrollableScrollPhysics(),
          // Sistem gezinme çubuğu: ListView'e elle padding verilince Flutter bu boşluğu eklemiyor.
          padding: EdgeInsets.fromLTRB(16, 2, 16, 28 + MediaQuery.of(context).viewPadding.bottom),
          children: [
            if (note != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 16),
                child: Text(note!, style: TextStyle(fontSize: 13.5, height: 1.45, color: c.muted)),
              ),
            ...children,
          ],
        ),
      ),
    );
  }
}

/// Simge kutusu: kart başlıklarında ve bölüm listesinde.
class AdminIconTile extends StatelessWidget {
  const AdminIconTile(this.icon, {super.key, this.color, this.size = 36});

  final IconData icon;
  final Color? color;
  final double size;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: color?.withValues(alpha: 0.13) ?? c.surface2,
        borderRadius: BorderRadius.circular(size * 0.29),
        border: color == null ? Border.all(color: c.border) : null,
      ),
      child: Icon(icon, size: size * 0.52, color: color ?? c.accentText),
    );
  }
}

/// Başlıklı kart. [badge] başlığın yanında (sığmazsa altında) durur, [trailing] sağ üstte; [flush] gövdeyi kenarlara dayar
/// (satır listeleri kendi boşluğunu verir).
class AdminPanel extends StatelessWidget {
  const AdminPanel({super.key, this.icon, this.title, this.note, this.badge, this.trailing, this.child, this.flush = false});

  final IconData? icon;
  final String? title;
  final String? note;
  final Widget? badge;
  final Widget? trailing;
  final Widget? child;
  final bool flush;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Container(
      margin: const EdgeInsets.only(bottom: 14),
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        color: Theme.of(context).cardTheme.color,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: c.border),
      ),
      child: Material(
        type: MaterialType.transparency,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (title != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 14),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (icon != null) ...[AdminIconTile(icon!), const SizedBox(width: 12)],
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          // Açıklaması yoksa başlık simge kutusunun ortasına hizalanır.
                          if (note == null && icon != null) const SizedBox(height: 7),
                          Wrap(
                            spacing: 10,
                            runSpacing: 6,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [Text(title!, style: AppText.display(size: 17)), ?badge],
                          ),
                          if (note != null) ...[
                            const SizedBox(height: 4),
                            Text(note!, style: TextStyle(fontSize: 13, color: c.muted, height: 1.4)),
                          ],
                        ],
                      ),
                    ),
                    if (trailing != null) ...[const SizedBox(width: 8), trailing!],
                  ],
                ),
              ),
            if (child != null) Padding(padding: flush ? EdgeInsets.zero : EdgeInsets.fromLTRB(16, title == null ? 16 : 0, 16, 16), child: child),
          ],
        ),
      ),
    );
  }
}

/// Kartların arasındaki grup başlığı ("Veri toplama").
class AdminGroupTitle extends StatelessWidget {
  const AdminGroupTitle(this.title, {super.key});

  final String title;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(4, 8, 4, 8),
        child: Text(title, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: AppColors.of(context).muted)),
      );
}

// ---------------------------------------------------------------------------
// Sayaçlar
// ---------------------------------------------------------------------------

class AdminFigure {
  const AdminFigure(this.label, this.value, {this.note, this.level, this.text = false});

  final String label;

  /// null: henüz bilinmiyor ya da sayılamadı ("—").
  final String? value;
  final String? note;
  final AdminLevel? level;

  /// Değer sayı değil metin (sunucu adı gibi): küçük yazılır, satıra sığmazsa alta geçer.
  final bool text;
}

/// Kartın içindeki sayaç dizisi: çerçevesiz, yalnız etiket ve sayı. Renk, etiketin yanındaki noktadadır; sayı metin renginde kalır.
class AdminFigures extends StatelessWidget {
  const AdminFigures(this.items, {super.key, this.columns = 2});

  final List<AdminFigure> items;
  final int columns;

  @override
  Widget build(BuildContext context) {
    final rows = <Widget>[];
    for (var i = 0; i < items.length; i += columns) {
      if (i > 0) rows.add(const SizedBox(height: 16));
      rows.add(
        Row(
          // Etiketlerden biri iki satıra inse de sayılar aynı hizada durur; altında not varsa üstten hizalanır.
          crossAxisAlignment: items.skip(i).take(columns).any((item) => item.note != null || item.text) ? CrossAxisAlignment.start : CrossAxisAlignment.end,
          children: [
            for (var k = i; k < i + columns; k++) ...[
              if (k > i) const SizedBox(width: 14),
              Expanded(child: k < items.length ? _FigureCell(items[k]) : const SizedBox.shrink()),
            ],
          ],
        ),
      );
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: rows);
  }
}

class _FigureCell extends StatelessWidget {
  const _FigureCell(this.item);

  final AdminFigure item;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final ink = Theme.of(context).colorScheme.onSurface;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text.rich(
          TextSpan(
            children: [
              if (item.level != null)
                WidgetSpan(
                  alignment: PlaceholderAlignment.middle,
                  child: Padding(padding: const EdgeInsets.only(right: 7), child: AdminDot(AdminTone.of(context).level(item.level!))),
                ),
              TextSpan(text: item.label),
            ],
          ),
          style: TextStyle(fontSize: 13, height: 1.3, color: c.muted),
        ),
        const SizedBox(height: 4),
        if (item.text && item.value != null)
          Text(item.value!, style: TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, height: 1.3, color: ink))
        else
          // Sayı ortasından bölünmez: sığmazsa biraz küçülür, kesilmez.
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              item.value ?? '—',
              maxLines: 1,
              softWrap: false,
              style: AppText.num(size: 22, weight: FontWeight.w600, color: item.value == null ? c.faint : ink),
            ),
          ),
        if (item.note != null) ...[
          const SizedBox(height: 2),
          Text(item.note!, style: TextStyle(fontSize: 12, height: 1.35, color: c.muted)),
        ],
      ],
    );
  }
}

class AdminDot extends StatelessWidget {
  const AdminDot(this.color, {super.key, this.size = 8});

  final Color color;
  final double size;

  @override
  Widget build(BuildContext context) => Container(width: size, height: size, decoration: BoxDecoration(color: color, shape: BoxShape.circle));
}

/// Pay çubuğu: etiket, yüzde, altında "parça / toplam".
class AdminProgress extends StatelessWidget {
  const AdminProgress({super.key, required this.label, required this.value, required this.total});

  final String label;
  final int value;
  final int total;

  /// %99,6 gibi değer "tamamlandı" sanılmasın diye 100'e yuvarlanmaz.
  static String percentText(int value, int total) {
    if (total <= 0) return '—';
    final percent = (value / total * 100).clamp(0.0, 100.0);
    return percent >= 99.5 && value < total ? '%${percent.toStringAsFixed(1).replaceFirst('.', ',')}' : '%${percent.round()}';
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Expanded(child: Text(label, style: TextStyle(fontSize: 13, height: 1.3, color: c.muted))),
            const SizedBox(width: 10),
            Text(percentText(value, total), style: AppText.num(size: 15, weight: FontWeight.w600)),
          ],
        ),
        const SizedBox(height: 7),
        ClipRRect(
          borderRadius: BorderRadius.circular(4),
          child: LinearProgressIndicator(value: total <= 0 ? 0 : (value / total).clamp(0.0, 1.0), minHeight: 6, backgroundColor: c.surface2, color: AppTheme.accent),
        ),
        const SizedBox(height: 5),
        Text('${adminNumber(value)} / ${adminNumber(total)}', style: AppText.num(size: 12, color: c.muted)),
      ],
    );
  }
}

/// + yeni, − arşive giden, ~ güncellenen sayıları yan yana. Sıfırlar yazılmaz; hepsi sıfırsa tire.
class AdminDelta extends StatelessWidget {
  const AdminDelta({super.key, this.added = 0, this.removed = 0, this.updated = 0, this.size = 13, this.bold = false, this.end = false});

  /// Sunucudaki {added, removed, updated} nesnesinden.
  factory AdminDelta.of(Object? delta, {double size = 13, bool bold = false, bool end = false}) {
    final map = delta is Map ? delta : const {};
    return AdminDelta(
      added: adminInt(map['added']),
      removed: adminInt(map['removed']),
      updated: adminInt(map['updated']),
      size: size,
      bold: bold,
      end: end,
    );
  }

  final int added;
  final int removed;
  final int updated;
  final double size;
  final bool bold;

  /// Sağa yaslı (satırın sonunda).
  final bool end;

  bool get isEmpty => added == 0 && removed == 0 && updated == 0;

  @override
  Widget build(BuildContext context) {
    final tone = AdminTone.of(context);
    Widget part(String text, Color color) => Text(text, style: AppText.num(size: size, weight: bold ? FontWeight.w700 : FontWeight.w600, color: color));
    if (isEmpty) return Text('—', style: AppText.num(size: size, color: AppColors.of(context).faint));
    return Wrap(
      spacing: 10,
      runSpacing: 1,
      alignment: end ? WrapAlignment.end : WrapAlignment.start,
      children: [
        if (added > 0) part('+${adminNumber(added)}', tone.plus),
        if (removed > 0) part('−${adminNumber(removed)}', tone.minus),
        if (updated > 0) part('~${adminNumber(updated)}', tone.updated),
      ],
    );
  }
}

/// İşaretlerin anlamı (tablolu kartların altında).
class AdminDeltaLegend extends StatelessWidget {
  const AdminDeltaLegend({super.key});

  @override
  Widget build(BuildContext context) {
    final tone = AdminTone.of(context);
    final style = TextStyle(fontSize: 12, color: AppColors.of(context).muted);
    TextSpan mark(String sign, Color color, String text) => TextSpan(
          children: [TextSpan(text: '$sign ', style: AppText.num(size: 13, weight: FontWeight.w700, color: color)), TextSpan(text: text)],
        );
    return Wrap(
      spacing: 14,
      runSpacing: 4,
      children: [
        Text.rich(mark('+', tone.plus, 'yeni'), style: style),
        Text.rich(mark('−', tone.minus, 'arşive giden'), style: style),
        Text.rich(mark('~', tone.updated, 'güncellenen'), style: style),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// Durum
// ---------------------------------------------------------------------------

/// Durum hapı: renkli nokta ya da simge, kısa metin.
class AdminPill extends StatelessWidget {
  const AdminPill(this.text, {super.key, this.level = AdminLevel.mute, this.color, this.icon, this.dot = false});

  final String text;
  final AdminLevel level;

  /// Verilirse [level] yerine bu renk.
  final Color? color;
  final IconData? icon;
  final bool dot;

  @override
  Widget build(BuildContext context) {
    final tint = color ?? AdminTone.of(context).level(level);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(color: tint.withValues(alpha: 0.13), borderRadius: BorderRadius.circular(99)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (dot) ...[AdminDot(tint, size: 6), const SizedBox(width: 6)],
          if (icon != null) ...[Icon(icon, size: 13, color: tint), const SizedBox(width: 5)],
          Flexible(child: Text(text, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: tint, height: 1.25))),
        ],
      ),
    );
  }
}

/// Bekleyen iş sayısı.
class AdminCountBadge extends StatelessWidget {
  const AdminCountBadge(this.count, {super.key});

  final int count;

  @override
  Widget build(BuildContext context) => Container(
        constraints: const BoxConstraints(minWidth: 22),
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
        decoration: BoxDecoration(color: AppTheme.accent, borderRadius: BorderRadius.circular(99)),
        child: Text(
          adminNumber(count),
          textAlign: TextAlign.center,
          style: AppText.num(size: 12, weight: FontWeight.w700, color: AppTheme.accentInk).copyWith(height: 1.2),
        ),
      );
}

class AdminNotice extends StatelessWidget {
  const AdminNotice({super.key, required this.level, required this.text, this.icon, this.onClose});

  final AdminLevel level;
  final String text;
  final IconData? icon;
  final VoidCallback? onClose;

  @override
  Widget build(BuildContext context) {
    final tint = AdminTone.of(context).level(level);
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 11, 12, 11),
      decoration: BoxDecoration(
        color: tint.withValues(alpha: 0.09),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: tint.withValues(alpha: 0.28)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon ?? (level == AdminLevel.ok ? Icons.check_circle_outline : level == AdminLevel.info ? Icons.info_outline : Icons.warning_amber_rounded), size: 19, color: tint),
          const SizedBox(width: 10),
          Expanded(child: Text(text, style: TextStyle(fontSize: 13.5, height: 1.45, color: Theme.of(context).colorScheme.onSurface))),
          if (onClose != null)
            InkWell(
              onTap: onClose,
              borderRadius: BorderRadius.circular(99),
              child: Tooltip(message: 'Kapat', child: Padding(padding: const EdgeInsets.all(2), child: Icon(Icons.close, size: 18, color: AppColors.of(context).muted))),
            ),
        ],
      ),
    );
  }
}

/// Boş liste durumu: simge, başlık, kısa açıklama.
class AdminEmpty extends StatelessWidget {
  const AdminEmpty({super.key, required this.icon, required this.title, this.message});

  final IconData icon;
  final String title;
  final String? message;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 20),
      child: Column(
        children: [
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(color: c.surface2, shape: BoxShape.circle),
            child: Icon(icon, size: 22, color: c.muted),
          ),
          const SizedBox(height: 12),
          Text(title, textAlign: TextAlign.center, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
          if (message != null) ...[
            const SizedBox(height: 4),
            Text(message!, textAlign: TextAlign.center, style: TextStyle(fontSize: 13, color: c.muted, height: 1.4)),
          ],
        ],
      ),
    );
  }
}

/// Yüklenirken içeriğin yerini tutan bloklar (ekran zıplamasın).
class AdminSkeleton extends StatelessWidget {
  const AdminSkeleton({super.key, this.rows = 4, this.height = 44});

  final int rows;
  final double height;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Semantics(
      label: 'Yükleniyor',
      child: Column(
        children: [
          for (var i = 0; i < rows; i++)
            Container(
              height: height,
              margin: EdgeInsets.only(bottom: i == rows - 1 ? 0 : 10),
              decoration: BoxDecoration(color: c.surface2, borderRadius: BorderRadius.circular(12)),
            ),
        ],
      ),
    );
  }
}

/// Yüklenemeyen bölüm: sunucunun mesajı ve yeniden deneme.
class AdminFailure extends StatelessWidget {
  const AdminFailure(this.message, {super.key, required this.onRetry});

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AdminNotice(level: AdminLevel.bad, text: message),
          const SizedBox(height: 10),
          OutlinedButton.icon(onPressed: onRetry, icon: const Icon(Icons.refresh, size: 18), label: const Text('Yeniden dene')),
        ],
      );
}

// ---------------------------------------------------------------------------
// Seçim
// ---------------------------------------------------------------------------

class AdminOption<T> {
  const AdminOption(this.value, this.label, {this.count, this.icon});

  final T value;
  final String label;
  final int? count;
  final IconData? icon;
}

/// Tek seçimli düğme dizisi. Hepsi bir satıra sığıyorsa bitişik (bölmeli) çizilir, sığmıyorsa ayrı haplar hâlinde alta geçer;
/// hiçbir seçenek ekran dışında kalmaz.
class AdminSeg<T> extends StatelessWidget {
  const AdminSeg({super.key, required this.options, required this.selected, required this.onChanged, this.enabled = true, this.tapSelected = false});

  final List<AdminOption<T>> options;
  final T? selected;
  final ValueChanged<T> onChanged;
  final bool enabled;

  /// Seçili olana yeniden dokunmak da [onChanged] çağırır ("Gün seç" takvimi yeniden açar).
  final bool tapSelected;

  static const _pad = 11.0;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final ink = Theme.of(context).colorScheme.onSurface;
    const labelStyle = TextStyle(fontSize: 13, fontWeight: FontWeight.w600, height: 1.2);
    final countStyle = AppText.num(size: 11.5, color: c.muted);

    double widthOf(AdminOption<T> o) {
      final painter = TextPainter(
        text: TextSpan(children: [
          TextSpan(text: o.label, style: DefaultTextStyle.of(context).style.merge(labelStyle)),
          if (o.count != null) TextSpan(text: '  ${adminNumber(o.count!)}', style: countStyle),
        ]),
        textDirection: TextDirection.ltr,
        textScaler: MediaQuery.textScalerOf(context),
        maxLines: 1,
      )..layout();
      final width = painter.width + _pad * 2 + (o.icon == null ? 0 : 21);
      painter.dispose();
      return width.ceilToDouble() + 1;
    }

    Widget content(AdminOption<T> o, bool on) => Row(
          mainAxisSize: MainAxisSize.min,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            if (o.icon != null) ...[Icon(o.icon, size: 15, color: on ? ink : c.muted), const SizedBox(width: 6)],
            Flexible(
              child: Text.rich(
                TextSpan(children: [
                  TextSpan(text: o.label),
                  if (o.count != null) TextSpan(text: '  ${adminNumber(o.count!)}', style: countStyle),
                ]),
                style: labelStyle.copyWith(color: on ? ink : c.muted),
              ),
            ),
          ],
        );

    Widget button(AdminOption<T> o, {required bool joined}) {
      final on = o.value == selected;
      final radius = BorderRadius.circular(joined ? 9 : 99);
      return Semantics(
        button: true,
        selected: on,
        child: Material(
          color: on ? (joined ? Theme.of(context).cardTheme.color : AppTheme.accent.withValues(alpha: 0.15)) : (joined ? Colors.transparent : c.surface2),
          shape: RoundedRectangleBorder(
            borderRadius: radius,
            side: on
                ? BorderSide(color: joined ? c.borderStrong : AppTheme.accent.withValues(alpha: 0.6))
                : (joined ? BorderSide.none : BorderSide(color: c.border)),
          ),
          child: InkWell(
            borderRadius: radius,
            onTap: !enabled || (on && !tapSelected) ? null : () => onChanged(o.value),
            child: Container(
              constraints: const BoxConstraints(minHeight: 36),
              padding: const EdgeInsets.symmetric(horizontal: _pad, vertical: 7),
              alignment: joined ? Alignment.center : null,
              child: joined ? content(o, on) : Row(mainAxisSize: MainAxisSize.min, children: [Flexible(child: content(o, on))]),
            ),
          ),
        ),
      );
    }

    return Opacity(
      opacity: enabled ? 1 : 0.55,
      child: LayoutBuilder(
        builder: (context, box) {
          final widths = [for (final o in options) widthOf(o)];
          final total = widths.fold<double>(0, (a, b) => a + b);
          if (total + 8 > box.maxWidth) {
            return Wrap(spacing: 8, runSpacing: 8, children: [for (final o in options) button(o, joined: false)]);
          }
          return Container(
            padding: const EdgeInsets.all(3),
            decoration: BoxDecoration(color: c.surface2, borderRadius: BorderRadius.circular(12), border: Border.all(color: c.border)),
            child: Row(
              children: [
                // Boşluk, yazı genişliğiyle orantılı dağılır: uzun etiket sıkışmaz.
                for (var i = 0; i < options.length; i++) Expanded(flex: widths[i].round(), child: button(options[i], joined: true)),
              ],
            ),
          );
        },
      ),
    );
  }
}

/// Web panelindeki gün süzgeci: Bugün, Dün, Gün seç, Tümü. Seçim "GG.AA.YYYY"; [selected] null ise "Tümü".
/// Günler Türkiye saatine göredir (sunucu kayıtlarıyla aynı gün).
class AdminDayFilter extends StatelessWidget {
  const AdminDayFilter({super.key, required this.selected, required this.onChanged, this.allLabel = 'Tümü', this.firstDate});

  final String? selected;
  final ValueChanged<String?> onChanged;
  final String allLabel;

  /// Takvimde seçilebilecek ilk gün (veri o günden eskiye gitmiyorsa boş günler önerilmesin).
  final DateTime? firstDate;

  static const _pick = 'pick';
  static const _all = 'all';

  @override
  Widget build(BuildContext context) {
    final today = turkeyToday();
    final yesterday = turkeyDaysAgo(1);
    final custom = selected != null && selected != today && selected != yesterday;
    final current = custom ? _pick : selected ?? _all;
    return AdminSeg<String>(
      selected: current,
      tapSelected: true,
      onChanged: (value) {
        if (value == _pick) {
          _pickDay(context);
        } else if (value != current) {
          onChanged(value == _all ? null : value);
        }
      },
      options: [
        AdminOption(today, 'Bugün'),
        AdminOption(yesterday, 'Dün'),
        AdminOption(_pick, custom ? selected! : 'Gün seç', icon: Icons.calendar_month_outlined),
        AdminOption(_all, allLabel),
      ],
    );
  }

  Future<void> _pickDay(BuildContext context) async {
    final last = turkeyTodayDate();
    var first = firstDate ?? last.subtract(const Duration(days: 365));
    if (first.isAfter(last)) first = last;
    var initial = parseTrDay(selected) ?? last;
    if (initial.isBefore(first)) initial = first;
    if (initial.isAfter(last)) initial = last;
    final picked = await showDatePicker(
      context: context,
      initialDate: initial,
      firstDate: first,
      lastDate: last,
      helpText: 'Gün seç',
      cancelText: 'Vazgeç',
      confirmText: 'Göster',
    );
    if (picked != null) onChanged(formatTrDay(picked));
  }
}

// ---------------------------------------------------------------------------
// Satırlar
// ---------------------------------------------------------------------------

/// Kart içindeki satır listesi: aralarında ince çizgi, satırlar kenara dayanır ([AdminPanel.flush] ile).
class AdminRows extends StatelessWidget {
  const AdminRows(this.children, {super.key, this.topLine = true});

  final List<Widget> children;

  /// Kart başlığıyla ilk satır arasındaki çizgi.
  final bool topLine;

  @override
  Widget build(BuildContext context) {
    final line = Divider(height: 1, color: AppColors.of(context).border);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var i = 0; i < children.length; i++) ...[if (i > 0 || topLine) line, children[i]],
      ],
    );
  }
}

/// Dokunulabilen satır; içerik [AdminRows] içinde aynı iç boşlukla hizalanır.
class AdminRow extends StatelessWidget {
  const AdminRow({super.key, required this.child, this.onTap, this.chevron = false});

  final Widget child;
  final VoidCallback? onTap;
  final bool chevron;

  @override
  Widget build(BuildContext context) {
    final body = Padding(
      padding: EdgeInsets.fromLTRB(16, 12, chevron ? 10 : 16, 12),
      child: chevron
          ? Row(children: [Expanded(child: child), const SizedBox(width: 6), Icon(Icons.chevron_right, size: 20, color: AppColors.of(context).faint)])
          : child,
    );
    return onTap == null ? body : InkWell(onTap: onTap, child: body);
  }
}

/// "Etiket: değer" çiftleri; satıra sığmayan alta geçer. Boş değerliler çağıran tarafta elenir.
class AdminFacts extends StatelessWidget {
  const AdminFacts(this.items, {super.key});

  final List<(String, Widget)> items;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Wrap(
      spacing: 14,
      runSpacing: 3,
      children: [
        for (final (label, value) in items)
          Row(
            mainAxisSize: MainAxisSize.min,
            children: [Flexible(child: Text('$label ', style: TextStyle(fontSize: 12.5, color: c.muted))), value],
          ),
      ],
    );
  }
}

/// İlan satırı: küçük fotoğraf, başlık, bilgi satırı; altında isteğe bağlı durum ve düğmeler.
class AdminCarRow extends StatelessWidget {
  const AdminCarRow({super.key, required this.title, this.imageUrl, this.meta, this.below, this.actions = const [], this.onTap, this.dimmed = false});

  final String title;
  final String? imageUrl;
  final String? meta;
  final Widget? below;
  final List<Widget> actions;
  final VoidCallback? onTap;

  /// Arşive alınan ilan listede soluk kalır.
  final bool dimmed;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Opacity(
      opacity: dimmed ? 0.55 : 1,
      child: AdminRow(
        onTap: onTap,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _body(c),
            if (actions.isNotEmpty) ...[const SizedBox(height: 10), Wrap(spacing: 8, runSpacing: 8, children: actions)],
          ],
        ),
      ),
    );
  }

  Widget _body(AppColors c) => Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(10),
              child: SizedBox(
                width: 72,
                height: 54,
                child: (imageUrl ?? '').isEmpty
                    ? ColoredBox(color: c.surface2, child: Icon(Icons.directions_car_outlined, size: 22, color: c.faint))
                    : ColoredBox(color: c.surface2, child: ListingImage(url: imageUrl!, cacheWidth: 180)),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, height: 1.3)),
                  if ((meta ?? '').isNotEmpty) ...[
                    const SizedBox(height: 3),
                    Text(meta!, style: TextStyle(fontSize: 12.5, color: c.muted, height: 1.35)),
                  ],
                  if (below != null) ...[const SizedBox(height: 6), below!],
                ],
              ),
            ),
          ],
        );
}

/// Küçük eylem düğmesi ("Onayla", "Arşivle").
class AdminAction extends StatelessWidget {
  const AdminAction(this.label, {super.key, this.icon, this.iconAtEnd = false, this.level, required this.onPressed});

  final String label;
  final IconData? icon;
  final bool iconAtEnd;

  /// null: nötr.
  final AdminLevel? level;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final tint = level == null ? Theme.of(context).colorScheme.onSurface : AdminTone.of(context).level(level!);
    final style = TextButton.styleFrom(
      foregroundColor: tint,
      backgroundColor: level == null ? c.surface2 : tint.withValues(alpha: 0.12),
      side: BorderSide(color: level == null ? c.border : tint.withValues(alpha: 0.3)),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      minimumSize: const Size(0, 36),
      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
      textStyle: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, height: 1.2),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
    );
    return icon == null
        ? TextButton(onPressed: onPressed, style: style, child: Text(label))
        : TextButton.icon(
            onPressed: onPressed,
            style: style,
            icon: Icon(icon, size: 16),
            iconAlignment: iconAtEnd ? IconAlignment.end : IconAlignment.start,
            label: Text(label),
          );
  }
}

/// Listenin sonundaki "Daha fazla göster".
class AdminMore extends StatelessWidget {
  const AdminMore({super.key, required this.onPressed, this.busy = false, this.label = 'Daha fazla göster', this.summary});

  final VoidCallback onPressed;
  final bool busy;
  final String label;
  final String? summary;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          OutlinedButton(
            onPressed: busy ? null : onPressed,
            style: OutlinedButton.styleFrom(side: BorderSide(color: c.border), backgroundColor: c.surface2, padding: const EdgeInsets.symmetric(vertical: 11)),
            child: Text(busy ? 'Yükleniyor…' : label),
          ),
          if (summary != null) ...[
            const SizedBox(height: 8),
            Text(summary!, textAlign: TextAlign.center, style: AppText.num(size: 12, color: c.muted)),
          ],
        ],
      ),
    );
  }
}

/// Motorun ve bekçinin son günlük satırları; hata kırmızı, mola sarı, başarı yeşil.
class AdminLogBox extends StatelessWidget {
  const AdminLogBox(this.lines, {super.key, required this.empty});

  final List<String> lines;
  final String empty;

  static AdminLevel? levelOf(String line) {
    final lower = line.toLowerCase();
    if (RegExp('⚠|🛑|❌', unicode: true).hasMatch(line) || lower.contains('hata') || RegExp(r'\b(429|403)\b').hasMatch(line)) return AdminLevel.bad;
    if (line.contains('⏸') || lower.contains('mola')) return AdminLevel.warn;
    if (line.contains('✅')) return AdminLevel.ok;
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    if (lines.isEmpty) return Text(empty, style: TextStyle(fontSize: 13, color: c.muted));
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
      decoration: BoxDecoration(
        color: Theme.of(context).scaffoldBackgroundColor,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: c.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final line in lines)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 2.5),
              child: Text(
                adminPlain(line),
                style: AppText.num(size: 11.5, color: levelOf(line) == null ? c.muted : tone.level(levelOf(line)!)).copyWith(height: 1.45),
              ),
            ),
        ],
      ),
    );
  }
}

/// Günlük kartı: en yeni satırlar altta; önce son sekizi, istenirse hepsi görünür.
class AdminLogPanel extends StatefulWidget {
  const AdminLogPanel({super.key, required this.title, required this.lines, required this.empty});

  final String title;

  /// Eskiden yeniye.
  final List<String> lines;
  final String empty;

  static const previewCount = 8;

  static List<String> linesOf(Object? logs) => (logs as List?)?.map((l) => l.toString()).toList() ?? const [];

  @override
  State<AdminLogPanel> createState() => _AdminLogPanelState();
}

class _AdminLogPanelState extends State<AdminLogPanel> {
  bool _open = false;

  @override
  Widget build(BuildContext context) {
    final lines = widget.lines;
    final hidden = lines.length - AdminLogPanel.previewCount;
    return AdminPanel(
      icon: Icons.terminal,
      title: widget.title,
      note: lines.isEmpty ? null : 'En yeni satır altta.',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AdminLogBox(_open || hidden <= 0 ? lines : lines.sublist(hidden), empty: widget.empty),
          if (hidden > 0)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton(
                onPressed: () => setState(() => _open = !_open),
                style: TextButton.styleFrom(foregroundColor: adminAccentText(context), padding: const EdgeInsets.symmetric(horizontal: 8)),
                child: Text(_open ? 'Daha az göster' : 'Hepsini göster (${lines.length})'),
              ),
            ),
        ],
      ),
    );
  }
}

/// Aşağıdan açılan ayrıntı penceresi: başlık, alt satır, kaydırılan içerik. Sistem çubuğu boşluğu içerikte karşılanır.
Future<void> showAdminSheet(BuildContext context, {required String title, String? note, required List<Widget> Function(BuildContext context) children}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (_) => AdminSheet(title: title, note: note, children: children),
  );
}

class AdminSheet extends StatelessWidget {
  const AdminSheet({super.key, required this.title, this.note, required this.children, this.initial = 0.86});

  final String title;
  final String? note;
  final List<Widget> Function(BuildContext context) children;
  final double initial;

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: initial,
      minChildSize: 0.4,
      maxChildSize: 0.96,
      builder: (context, controller) => ListView(
        controller: controller,
        padding: EdgeInsets.fromLTRB(16, 0, 16, 24 + media.viewInsets.bottom + media.padding.bottom),
        children: [
          Text(title, style: AppText.display(size: 19)),
          if (note != null) ...[
            const SizedBox(height: 5),
            Text(note!, style: TextStyle(fontSize: 13, height: 1.4, color: AppColors.of(context).muted)),
          ],
          const SizedBox(height: 16),
          ...children(context),
        ],
      ),
    );
  }
}

/// Kartın içindeki arama kutusu. [onSearch] yazmaya ara verilince ([delay]) ya da klavyedeki arama tuşuyla çağrılır.
class AdminSearch extends StatefulWidget {
  const AdminSearch({super.key, required this.hint, required this.onSearch, this.delay = const Duration(milliseconds: 400)});

  final String hint;
  final ValueChanged<String> onSearch;
  final Duration delay;

  @override
  State<AdminSearch> createState() => _AdminSearchState();
}

class _AdminSearchState extends State<AdminSearch> {
  final _text = TextEditingController();
  Timer? _wait;
  String _sent = '';

  @override
  void dispose() {
    _wait?.cancel();
    _text.dispose();
    super.dispose();
  }

  void _send() {
    _wait?.cancel();
    final value = _text.text.trim();
    if (value == _sent) return;
    _sent = value;
    widget.onSearch(value);
  }

  void _changed() {
    _wait?.cancel();
    _wait = Timer(widget.delay, _send);
    setState(() {});
  }

  @override
  Widget build(BuildContext context) => TextField(
        controller: _text,
        textInputAction: TextInputAction.search,
        onChanged: (_) => _changed(),
        onSubmitted: (_) => _send(),
        decoration: InputDecoration(
          hintText: widget.hint,
          isDense: true,
          prefixIcon: const Icon(Icons.search, size: 20),
          suffixIcon: _text.text.isEmpty
              ? null
              : IconButton(
                  icon: const Icon(Icons.close, size: 18),
                  tooltip: 'Temizle',
                  onPressed: () {
                    _text.clear();
                    _send();
                    setState(() {});
                  },
                ),
        ),
      );
}

/// Pay satırı: etiket, sayı, altında çubuk (ülkeler, sayfalar).
class AdminShareRow extends StatelessWidget {
  const AdminShareRow({super.key, required this.label, required this.value, required this.share, this.note});

  final String label;
  final String value;

  /// 0–1.
  final double share;
  final String? note;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 7),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: Text(label, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500, height: 1.35))),
              const SizedBox(width: 12),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 130),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(value, style: AppText.num(size: 13.5, weight: FontWeight.w600)),
                    if (note != null) Text(note!, textAlign: TextAlign.right, style: TextStyle(fontSize: 12, height: 1.35, color: c.muted)),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: LinearProgressIndicator(value: share.clamp(0.01, 1.0), minHeight: 5, backgroundColor: c.surface2, color: AppTheme.accent),
          ),
        ],
      ),
    );
  }
}

/// Dokununca ilanı açan başlık; ilan silinmişse soluk yazılır.
class AdminCarLink extends StatelessWidget {
  const AdminCarLink(this.title, {super.key, required this.carId, this.size = 15.5});

  final String title;
  final String? carId;
  final double size;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final open = (carId ?? '').isNotEmpty;
    final text = Text.rich(
      TextSpan(children: [
        TextSpan(text: title),
        if (open) WidgetSpan(alignment: PlaceholderAlignment.middle, child: Icon(Icons.chevron_right, size: size + 3, color: c.faint)),
      ]),
      style: TextStyle(fontSize: size, fontWeight: FontWeight.w600, height: 1.3, color: open ? null : c.muted),
    );
    return open ? Semantics(button: true, child: InkWell(borderRadius: BorderRadius.circular(6), onTap: () => openAdminCar(context, carId), child: text)) : text;
  }
}

/// Satırın sağındaki silme simgesi. Her satırda kırmızı düğme durmasın diye soluk; onay penceresi silmeden önce sorar.
class AdminTrash extends StatelessWidget {
  const AdminTrash({super.key, required this.onPressed});

  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) => IconButton(
        tooltip: 'Sil',
        onPressed: onPressed,
        icon: const Icon(Icons.delete_outline, size: 20),
        color: AppColors.of(context).muted,
        visualDensity: VisualDensity.compact,
        // Simge, üstündeki fiyatla aynı sağ kenara dayanır; dokunma alanı küçülmez.
        padding: EdgeInsets.zero,
        alignment: Alignment.centerRight,
      );
}

void openAdminCar(BuildContext context, String? carId) {
  if ((carId ?? '').isEmpty) return;
  Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => DetailScreen(carId: carId!)));
}

/// Uzun seçenek listesi (kaynaklar) için aşağıdan açılan seçim; vazgeçilirse null.
Future<String?> showAdminPick(BuildContext context, {required String title, required String selected, required List<(String, String)> options}) => showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (context) => SingleChildScrollView(
        padding: EdgeInsets.only(bottom: 12 + MediaQuery.of(context).padding.bottom),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(padding: const EdgeInsets.fromLTRB(20, 0, 20, 8), child: Text(title, style: AppText.display(size: 18))),
            for (final (value, label) in options)
              ListTile(
                contentPadding: const EdgeInsets.symmetric(horizontal: 20),
                title: Text(label, style: TextStyle(fontSize: 15, fontWeight: value == selected ? FontWeight.w700 : FontWeight.w500)),
                trailing: value == selected ? Icon(Icons.check, color: adminAccentText(context)) : null,
                onTap: () => Navigator.pop(context, value),
              ),
          ],
        ),
      ),
    );

/// Üyeye gösterilecek sebebi sorar. Vazgeçilirse null; [needed] ise boş sebep gönderilemez.
Future<String?> adminAskReason(BuildContext context, {required String title, required String hint, required String action, bool needed = false}) => showDialog<String>(
      context: context,
      builder: (_) => _ReasonDialog(title: title, hint: hint, action: action, needed: needed),
    );

class _ReasonDialog extends StatefulWidget {
  const _ReasonDialog({required this.title, required this.hint, required this.action, required this.needed});

  final String title;
  final String hint;
  final String action;
  final bool needed;

  @override
  State<_ReasonDialog> createState() => _ReasonDialogState();
}

class _ReasonDialogState extends State<_ReasonDialog> {
  final _text = TextEditingController();

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text(widget.title),
        content: TextField(
          controller: _text,
          autofocus: true,
          minLines: 2,
          maxLines: 5,
          maxLength: 500,
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(hintText: widget.hint, counterText: ''),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Vazgeç')),
          FilledButton(
            onPressed: widget.needed && _text.text.trim().isEmpty ? null : () => Navigator.pop(context, _text.text.trim()),
            child: Text(widget.action),
          ),
        ],
      );
}

/// Geri alınamayan işlemden önce onay; "Vazgeç" ya da dışarı dokunma false döner.
Future<bool> adminConfirm(BuildContext context, {required String title, required String text, required String action, bool danger = false}) async {
  final tint = danger ? AdminTone.of(context).minus : null;
  final ok = await showDialog<bool>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(title),
      content: Text(text),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Vazgeç')),
        FilledButton(
          style: tint == null ? null : FilledButton.styleFrom(backgroundColor: tint, foregroundColor: Theme.of(context).colorScheme.onError),
          onPressed: () => Navigator.pop(context, true),
          child: Text(action),
        ),
      ],
    ),
  );
  return ok == true;
}

void adminToast(BuildContext context, String text) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));
}
