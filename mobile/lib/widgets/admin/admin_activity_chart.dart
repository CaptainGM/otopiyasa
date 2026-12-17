import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Bir günün ilan hareketi (günlük özet ucundaki `days[]` satırı).
class AdminActivityDay {
  const AdminActivityDay({required this.date, this.added = 0, this.removed = 0, this.updated = 0, this.checked = 0, this.checkedSeconds = 0});

  factory AdminActivityDay.fromJson(Map<String, dynamic> json) {
    final total = ((json['totals'] as Map?)?['total'] as Map?) ?? const {};
    return AdminActivityDay(
      date: json['date']?.toString() ?? '',
      added: adminInt(total['added']),
      removed: adminInt(total['removed']),
      updated: adminInt(total['updated']),
      checked: adminInt(json['watcherChecked']),
      checkedSeconds: adminInt(json['watcherActiveSeconds']),
    );
  }

  /// GG.AA.YYYY
  final String date;
  final int added;
  final int removed;
  final int updated;
  final int checked;
  final int checkedSeconds;

  /// Eskiden yeniye sıralı günler. Metne göre sıralansa ay dönümünde 30.11, 13.12'nin önüne geçerdi.
  static List<AdminActivityDay> listOf(Object? days) {
    final list = adminMaps(days).map(AdminActivityDay.fromJson).toList();
    int key(AdminActivityDay d) => parseTrDay(d.date)?.millisecondsSinceEpoch ?? 0;
    list.sort((a, b) => key(a).compareTo(key(b)));
    return list;
  }
}

/// Ekseni yuvarlak sayıda bitirir: 1.730 → 2.000.
double adminNiceMax(num value) {
  if (value <= 5) return 5;
  final unit = math.pow(10, (math.log(value) / math.ln10 + 1e-9).floor()).toDouble();
  for (final k in const [1, 1.5, 2, 3, 4, 5, 7.5, 10]) {
    if (k * unit >= value) return k * unit;
  }
  return value.toDouble();
}

/// Son günlerin ilan hareketi: sıfır çizgisinin üstünde eklenen, altında arşive giden. Yön (yukarı / aşağı) rengi tek başına
/// bırakmaz. Güne dokununca (ya da parmağı kaydırınca) [onSelect] o günü verir; sayılar çağıranın üstteki satırında yazar.
class AdminActivityChart extends StatelessWidget {
  const AdminActivityChart({super.key, required this.days, required this.selected, required this.onSelect, this.height = 132});

  final List<AdminActivityDay> days;
  final String? selected;
  final ValueChanged<String> onSelect;

  /// Çubuk alanının yüksekliği (tarih satırı buna eklenir).
  final double height;

  static const axisWidth = 40.0;
  static const _labelHeight = 22.0;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    if (days.isEmpty) return SizedBox(height: height);
    final top = adminNiceMax(days.map((d) => d.added).reduce(math.max));
    final bottom = adminNiceMax(days.map((d) => d.removed).reduce(math.max));
    final today = turkeyToday();
    final picked = days.where((d) => d.date == selected).firstOrNull;

    return Semantics(
      label: 'Son ${days.length} günün ilan hareketi',
      value: picked == null ? null : '${picked.date}: ${adminNumber(picked.added)} eklenen, ${adminNumber(picked.removed)} arşive giden',
      child: LayoutBuilder(
        builder: (context, box) {
          final slot = (box.maxWidth - axisWidth) / days.length;
          void pick(Offset at) {
            final index = ((at.dx - axisWidth) / slot).floor().clamp(0, days.length - 1);
            if (at.dx >= axisWidth - 6 && days[index].date != selected) onSelect(days[index].date);
          }

          return GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTapDown: (d) => pick(d.localPosition),
            onHorizontalDragUpdate: (d) => pick(d.localPosition),
            child: CustomPaint(
              size: Size(box.maxWidth, height + _labelHeight),
              painter: _ActivityPainter(
                days: days,
                selected: selected,
                today: today,
                top: top,
                bottom: bottom,
                height: height,
                up: tone.plus,
                down: tone.minus,
                grid: c.border,
                zero: c.borderStrong,
                highlight: c.surface2,
                ink: Theme.of(context).colorScheme.onSurface,
                muted: c.muted,
                scaler: MediaQuery.textScalerOf(context),
              ),
            ),
          );
        },
      ),
    );
  }
}

class _ActivityPainter extends CustomPainter {
  _ActivityPainter({
    required this.days,
    required this.selected,
    required this.today,
    required this.top,
    required this.bottom,
    required this.height,
    required this.up,
    required this.down,
    required this.grid,
    required this.zero,
    required this.highlight,
    required this.ink,
    required this.muted,
    required this.scaler,
  });

  final List<AdminActivityDay> days;
  final String? selected;
  final String today;
  final double top;
  final double bottom;
  final double height;
  final Color up;
  final Color down;
  final Color grid;
  final Color zero;
  final Color highlight;
  final Color ink;
  final Color muted;
  final TextScaler scaler;

  TextPainter _text(String text, Color color, {bool bold = false}) => TextPainter(
        text: TextSpan(text: text, style: AppText.num(size: 10.5, weight: bold ? FontWeight.w700 : FontWeight.w500, color: color)),
        textDirection: TextDirection.ltr,
        textScaler: scaler.clamp(maxScaleFactor: 1.2),
      )..layout();

  @override
  void paint(Canvas canvas, Size size) {
    const left = AdminActivityChart.axisWidth;
    final slot = (size.width - left) / days.length;
    final zeroY = height * top / (top + bottom);
    final perUnit = height / (top + bottom);

    void line(double y, Color color) => canvas.drawLine(Offset(left, y), Offset(size.width, y), Paint()..color = color);
    line(0.5, grid);
    line(height - 0.5, grid);

    void axis(String text, double y) {
      final p = _text(text, muted);
      p.paint(canvas, Offset(left - 8 - p.width, (y - p.height / 2).clamp(0, height - p.height)));
    }

    axis(adminNumber(top), 0);
    // Alt taraf kısaysa 0 ile alt sınırın yazıları üst üste binerdi; o zaman yalnız sınır yazılır.
    if (height - zeroY > 24 && zeroY > 24) axis('0', zeroY);
    axis(adminNumber(bottom), height);

    final barWidth = math.min(20.0, math.max(4.0, slot * 0.58));
    final selectedIndex = days.indexWhere((d) => d.date == selected);
    if (selectedIndex >= 0) {
      canvas.drawRRect(
        RRect.fromRectAndRadius(Rect.fromLTWH(left + slot * selectedIndex + 1, 0, slot - 2, size.height), const Radius.circular(7)),
        Paint()..color = highlight,
      );
    }

    for (var i = 0; i < days.length; i++) {
      final x = left + slot * i + (slot - barWidth) / 2;
      final alpha = selectedIndex < 0 || i == selectedIndex ? 1.0 : 0.5;
      const r = Radius.circular(4);
      if (days[i].added > 0) {
        final h = math.max(2.0, days[i].added * perUnit - 1);
        canvas.drawRRect(RRect.fromRectAndCorners(Rect.fromLTWH(x, zeroY - 1 - h, barWidth, h), topLeft: r, topRight: r), Paint()..color = up.withValues(alpha: alpha));
      }
      if (days[i].removed > 0) {
        final h = math.max(2.0, days[i].removed * perUnit - 1);
        canvas.drawRRect(RRect.fromRectAndCorners(Rect.fromLTWH(x, zeroY + 1, barWidth, h), bottomLeft: r, bottomRight: r), Paint()..color = down.withValues(alpha: alpha));
      }
    }
    line(zeroY, zero);

    // Tarihler sağdan sola, birbirine değmeyecek aralıkla; seçili günün tarihi her zaman yazılır.
    final labels = [for (final d in days) d.date == today ? 'bugün' : shortTrDay(d.date)];
    double? limit;
    Rect? taken;
    void label(int i, {required bool strong}) {
      final p = _text(labels[i], strong ? ink : muted, bold: strong);
      final x = (left + slot * (i + 0.5) - p.width / 2).clamp(left - 6, size.width - p.width);
      final rect = Rect.fromLTWH(x.toDouble() - 3, height, p.width + 6, AdminActivityChart._labelHeight);
      if (!strong && ((limit != null && rect.right > limit!) || (taken != null && rect.overlaps(taken!)))) return;
      if (strong) {
        taken = rect;
      } else {
        limit = rect.left;
      }
      p.paint(canvas, Offset(x.toDouble(), height + 6));
    }

    if (selectedIndex >= 0) label(selectedIndex, strong: true);
    for (var i = days.length - 1; i >= 0; i--) {
      if (i != selectedIndex) label(i, strong: false);
    }
  }

  @override
  bool shouldRepaint(_ActivityPainter old) =>
      old.selected != selected || old.days != days || old.up != up || old.ink != ink || old.top != top || old.bottom != bottom || old.scaler != scaler;
}

/// Grafiğin renklerinin anlamı.
class AdminActivityLegend extends StatelessWidget {
  const AdminActivityLegend({super.key});

  @override
  Widget build(BuildContext context) {
    final tone = AdminTone.of(context);
    final style = TextStyle(fontSize: 12, color: AppColors.of(context).muted);
    Widget item(Color color, String text) => Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(width: 10, height: 10, decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(3))),
            const SizedBox(width: 6),
            Text(text, style: style),
          ],
        );
    return Wrap(spacing: 14, runSpacing: 4, children: [item(tone.plus, 'Eklenen'), item(tone.minus, 'Arşive giden')]);
  }
}
