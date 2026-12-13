import 'package:flutter/material.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/turkey_date.dart';

/// Yönetim panelinin ortak parçaları: kart, başlık, sayaç kutusu, rozet, boş durum ve web panelindeki tarih süzgeci
/// (Bugün · Dün · Gün seç · Tümü). Sekmeler bunları kullanınca hepsi aynı görünür; renkler temadan gelir, açık temada da
/// okunur kalır.

/// Panelin veri renkleri: + yeni (yeşil), − arşive giden (kırmızı), ~ güncellenen (sarı), bilgi (mavi).
class AdminTone {
  const AdminTone._(this.plus, this.minus, this.updated, this.info);

  final Color plus;
  final Color minus;
  final Color updated;
  final Color info;

  static AdminTone of(BuildContext context) {
    final c = AppColors.of(context);
    final dark = Theme.of(context).brightness == Brightness.dark;
    return AdminTone._(c.cheap, c.pricey, dark ? const Color(0xFFFACC15) : const Color(0xFFA16207), c.fair);
  }
}

/// Vurgu renginin metin olarak okunur hâli (açık temada amber beyaz zeminde silik kalıyor).
Color adminAccentText(BuildContext context) =>
    Theme.of(context).brightness == Brightness.dark ? AppTheme.accent : const Color(0xFF9A6A0C);

/// Başlıklı kart: başlık, altında kısa açıklama, sağda isteğe bağlı eylem; gövde altta.
class AdminPanel extends StatelessWidget {
  const AdminPanel({
    super.key,
    this.title,
    this.subtitle,
    this.trailing,
    this.icon,
    required this.child,
    this.padding = const EdgeInsets.fromLTRB(16, 14, 16, 16),
    this.margin = const EdgeInsets.only(bottom: 14),
  });

  final String? title;
  final String? subtitle;
  final Widget? trailing;
  final IconData? icon;
  final Widget child;
  final EdgeInsets padding;
  final EdgeInsets margin;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Padding(
      padding: margin,
      child: Card(
        child: Padding(
          padding: padding,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (title != null) ...[
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (icon != null) ...[
                      Padding(
                        padding: const EdgeInsets.only(top: 1),
                        child: Icon(icon, size: 20, color: adminAccentText(context)),
                      ),
                      const SizedBox(width: 10),
                    ],
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(title!, style: AppText.display(size: 16.5, weight: FontWeight.w700)),
                          if (subtitle != null) ...[
                            const SizedBox(height: 3),
                            Text(subtitle!, style: TextStyle(fontSize: 12.5, color: c.muted, height: 1.35)),
                          ],
                        ],
                      ),
                    ),
                    if (trailing != null) ...[const SizedBox(width: 8), trailing!],
                  ],
                ),
                const SizedBox(height: 14),
              ],
              child,
            ],
          ),
        ),
      ),
    );
  }
}

/// Kart dışı bölüm başlığı (liste aralarında).
class AdminSectionTitle extends StatelessWidget {
  const AdminSectionTitle(this.title, {super.key, this.subtitle, this.trailing});

  final String title;
  final String? subtitle;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(2, 6, 2, 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: AppText.display(size: 17, weight: FontWeight.w700)),
                if (subtitle != null) ...[
                  const SizedBox(height: 3),
                  Text(subtitle!, style: TextStyle(fontSize: 12.5, color: c.muted, height: 1.35)),
                ],
              ],
            ),
          ),
          if (trailing != null) ...[const SizedBox(width: 8), trailing!],
        ],
      ),
    );
  }
}

/// Tek sayaç: küçük etiket, büyük rakam, isteğe bağlı açıklama. Dokunulabiliyorsa sağ üstte ok görünür.
class AdminStatTile extends StatelessWidget {
  const AdminStatTile({
    super.key,
    required this.label,
    required this.value,
    this.caption,
    this.color,
    this.icon,
    this.onTap,
  });

  final String label;
  final String value;
  final String? caption;
  final Color? color;
  final IconData? icon;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final scheme = Theme.of(context).colorScheme;
    return Material(
      color: c.surface2,
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.fromLTRB(14, 12, 12, 13),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: c.border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (icon != null) ...[
                    Icon(icon, size: 15, color: color ?? c.muted),
                    const SizedBox(width: 6),
                  ],
                  Expanded(
                    child: Text(label, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: c.muted, height: 1.25)),
                  ),
                  if (onTap != null) Icon(Icons.arrow_outward, size: 14, color: c.faint),
                ],
              ),
              const SizedBox(height: 6),
              // Sayı ortasından bölünmez ("+12.63 / 7" olmasın): sığmazsa yazı biraz küçülür, kesilmez.
              FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.centerLeft,
                child: Text(
                  value,
                  maxLines: 1,
                  softWrap: false,
                  style: AppText.num(size: 21, weight: FontWeight.w700, color: color ?? scheme.onSurface),
                ),
              ),
              if (caption != null) ...[
                const SizedBox(height: 2),
                Text(caption!, style: TextStyle(fontSize: 11.5, color: c.muted, height: 1.3)),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Sayaçları iki sütunlu ızgarada dizer (yükseklikler satır içinde eşitlenir).
class AdminStatGrid extends StatelessWidget {
  const AdminStatGrid({super.key, required this.tiles, this.spacing = 10});

  final List<Widget> tiles;
  final double spacing;

  @override
  Widget build(BuildContext context) {
    final rows = <Widget>[];
    for (var i = 0; i < tiles.length; i += 2) {
      // Tek kalan son sayaç tüm genişliği kullanır (yanında boş yarım kutu kalmasın).
      if (i + 1 >= tiles.length) {
        rows.add(tiles[i]);
        break;
      }
      rows.add(
        IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(child: tiles[i]),
              SizedBox(width: spacing),
              Expanded(child: tiles[i + 1]),
            ],
          ),
        ),
      );
      if (i + 2 < tiles.length) rows.add(SizedBox(height: spacing));
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: rows);
  }
}

/// Küçük renkli rozet ("Tamam", "Açık", "yönetici").
class AdminPill extends StatelessWidget {
  const AdminPill(this.text, {super.key, required this.color, this.icon});

  final String text;
  final Color color;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.13),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: color.withValues(alpha: 0.38)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[Icon(icon, size: 12, color: color), const SizedBox(width: 4)],
          Text(text, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: color, height: 1.2)),
        ],
      ),
    );
  }
}

/// Boş liste durumu: simge, başlık, kısa açıklama.
class AdminEmpty extends StatelessWidget {
  const AdminEmpty({super.key, required this.icon, required this.title, this.message, this.color});

  final IconData icon;
  final String title;
  final String? message;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 26),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: c.borderStrong),
      ),
      child: Column(
        children: [
          Container(
            width: 46,
            height: 46,
            decoration: BoxDecoration(color: (color ?? c.muted).withValues(alpha: 0.13), shape: BoxShape.circle),
            child: Icon(icon, size: 24, color: color ?? c.muted),
          ),
          const SizedBox(height: 12),
          Text(title, textAlign: TextAlign.center, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700)),
          if (message != null) ...[
            const SizedBox(height: 4),
            Text(message!, textAlign: TextAlign.center, style: TextStyle(fontSize: 12.5, color: c.muted, height: 1.4)),
          ],
        ],
      ),
    );
  }
}

/// + yeni, − arşive giden, ~ güncellenen sayıları. Sıfırlar yazılmaz; hepsi sıfırsa tire.
/// [vertical] tablo hücresinde alt alta, değilse yan yana dizer.
class AdminDelta extends StatelessWidget {
  const AdminDelta({
    super.key,
    required this.added,
    required this.removed,
    required this.updated,
    this.bold = false,
    this.vertical = true,
    this.size = 13,
    this.align = CrossAxisAlignment.end,
  });

  /// Sunucudaki {added, removed, updated} nesnesinden.
  factory AdminDelta.of(Map? delta, {bool bold = false, bool vertical = true, double size = 13, CrossAxisAlignment align = CrossAxisAlignment.end}) {
    int n(dynamic v) => (v as num?)?.toInt() ?? 0;
    return AdminDelta(
      added: n(delta?['added']),
      removed: n(delta?['removed']),
      updated: n(delta?['updated']),
      bold: bold,
      vertical: vertical,
      size: size,
      align: align,
    );
  }

  final int added;
  final int removed;
  final int updated;
  final bool bold;
  final bool vertical;
  final double size;
  final CrossAxisAlignment align;

  bool get isEmpty => added == 0 && removed == 0 && updated == 0;

  @override
  Widget build(BuildContext context) {
    final tone = AdminTone.of(context);
    final c = AppColors.of(context);
    final weight = bold ? FontWeight.w800 : FontWeight.w600;
    Widget part(String text, Color color) => Text(text, style: AppText.num(size: size, weight: weight, color: color));
    if (isEmpty) return Text('—', style: AppText.num(size: size, color: c.faint));
    final parts = [
      if (added > 0) part('+${adminNumber(added)}', tone.plus),
      if (removed > 0) part('−${adminNumber(removed)}', tone.minus),
      if (updated > 0) part('~${adminNumber(updated)}', tone.updated),
    ];
    if (vertical) return Column(crossAxisAlignment: align, children: parts);
    return Wrap(spacing: 8, runSpacing: 2, children: parts);
  }
}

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

/// Bekçinin çalışma süresi: 3 sa 20 dk (sıfırsa tire).
String adminDuration(int seconds) {
  if (seconds <= 0) return '—';
  final hours = seconds ~/ 3600;
  final minutes = ((seconds % 3600) / 60).round();
  if (hours == 0) return '$minutes dk';
  return minutes == 0 ? '$hours sa' : '$hours sa $minutes dk';
}

/// Web panelindeki tarih süzgeci: Bugün · Dün · Gün seç · Tümü. Seçim "GG.AA.YYYY"; [selected] null ise "Tümü".
/// Günler Türkiye saatine göredir (sunucu kayıtlarıyla aynı gün).
class AdminDayFilter extends StatelessWidget {
  const AdminDayFilter({
    super.key,
    required this.selected,
    required this.onChanged,
    this.countFor,
    this.allLabel = 'Tümü',
    this.showAll = true,
    this.firstDate,
  });

  final String? selected;
  final ValueChanged<String?> onChanged;

  /// Çipteki sayaç (webdeki "Bugün (12)"); null dönerse sayı yazılmaz. Tümü için gün null gelir.
  final int? Function(String? day)? countFor;
  final String allLabel;
  final bool showAll;

  /// Takvimde seçilebilecek ilk gün (veri o günden eskiye gitmiyorsa boş günler önerilmesin).
  final DateTime? firstDate;

  @override
  Widget build(BuildContext context) {
    final today = turkeyToday();
    final yesterday = turkeyDaysAgo(1);
    final isCustom = selected != null && selected != today && selected != yesterday;
    String withCount(String base, String? day) {
      final count = countFor?.call(day);
      return count == null ? base : '$base ($count)';
    }

    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        _DayChip(label: withCount('Bugün', today), selected: selected == today, onTap: () => onChanged(today)),
        _DayChip(label: withCount('Dün', yesterday), selected: selected == yesterday, onTap: () => onChanged(yesterday)),
        _DayChip(
          icon: Icons.calendar_month_outlined,
          label: isCustom ? withCount(selected!, selected) : 'Gün seç',
          selected: isCustom,
          onTap: () => _pick(context),
        ),
        if (showAll) _DayChip(label: withCount(allLabel, null), selected: selected == null, onTap: () => onChanged(null)),
      ],
    );
  }

  Future<void> _pick(BuildContext context) async {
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

class _DayChip extends StatelessWidget {
  const _DayChip({required this.label, required this.selected, required this.onTap, this.icon});

  final String label;
  final bool selected;
  final VoidCallback onTap;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final accentText = adminAccentText(context);
    final fg = selected ? accentText : Theme.of(context).colorScheme.onSurface.withValues(alpha: 0.82);
    return Material(
      color: selected ? AppTheme.accent.withValues(alpha: 0.14) : c.surface2,
      shape: StadiumBorder(side: BorderSide(color: selected ? AppTheme.accent.withValues(alpha: 0.6) : c.border)),
      child: InkWell(
        customBorder: const StadiumBorder(),
        onTap: onTap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 36),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (icon != null) ...[Icon(icon, size: 15, color: fg), const SizedBox(width: 6)],
                Text(
                  label,
                  style: TextStyle(fontSize: 13, fontWeight: selected ? FontWeight.w700 : FontWeight.w600, color: fg, height: 1.2),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Sekme içi seçim çipleri (talep durumu, ziyaretçi türü gibi): tek seçimli, satıra sığmazsa alta geçer.
class AdminChoiceChips<T> extends StatelessWidget {
  const AdminChoiceChips({super.key, required this.options, required this.selected, required this.onChanged});

  final List<(T, String)> options;
  final T selected;
  final ValueChanged<T> onChanged;

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        for (final (value, label) in options)
          _DayChip(label: label, selected: value == selected, onTap: () => onChanged(value)),
      ],
    );
  }
}
