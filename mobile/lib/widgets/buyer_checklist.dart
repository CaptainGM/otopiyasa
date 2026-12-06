import 'package:flutter/material.dart';
import 'package:otopiyasa/models/car.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/tr_text.dart';

/// "Satıcıya ve eksperde sorulacaklar" — web'deki BuyerChecklistCard ile aynı maddeler (sunucuda üretilir, bkz.
/// src/lib/buyer-checklist.ts). Maddeler ilandaki bilgilerden çıkar; her maddenin altında onu tetikleyen bilgi yazar.
/// Metinler kesilmez, dar ekranda satır kaydırılır.
class BuyerChecklist extends StatelessWidget {
  const BuyerChecklist({super.key, required this.items, this.showHeader = true, this.forceDark = false});

  final List<ChecklistItem> items;
  final bool showHeader;

  /// Koyu zeminde sabit çizilen yerler (tahmin raporu) için: temadan bağımsız açık renk yazı.
  final bool forceDark;

  static const _order = ['satici', 'eksper', 'kendin'];

  Color _tone(bool dark, String who) {
    switch (who) {
      case 'eksper':
        return dark ? const Color(0xFF7DD3FC) : const Color(0xFF0369A1);
      case 'kendin':
        return dark ? const Color(0xFF6EE7B7) : const Color(0xFF047857);
      default:
        return dark ? const Color(0xFFFCD34D) : const Color(0xFFB45309);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (items.isEmpty) return const SizedBox.shrink();
    final dark = forceDark || Theme.of(context).brightness == Brightness.dark;
    final colors = AppColors.of(context);
    final textColor = forceDark ? Colors.white : Theme.of(context).colorScheme.onSurface;
    final mutedColor = forceDark ? Colors.white54 : colors.muted;

    final children = <Widget>[];
    if (showHeader) {
      children.addAll([
        Text('Satıcıya ve eksperde sorulacaklar',
            style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800, color: textColor)),
        const SizedBox(height: 3),
        Text('İlandaki bilgilere göre seçildi; her maddenin altında nedeni yazıyor.',
            style: TextStyle(fontSize: 11.5, color: mutedColor, height: 1.3)),
      ]);
    }
    for (final who in _order) {
      final rows = items.where((i) => i.who == who).toList();
      if (rows.isEmpty) continue;
      final tone = _tone(dark, who);
      children.add(Padding(
        padding: EdgeInsets.only(top: children.isEmpty ? 0 : 14),
        child: Text(
          trUpper(ChecklistItem.audienceLabels[who] ?? who),
          style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, letterSpacing: 0.4, color: tone),
        ),
      ));
      for (final item in rows) {
        children.add(Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Container(width: 6, height: 6, decoration: BoxDecoration(color: tone, shape: BoxShape.circle)),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(item.text, style: TextStyle(fontSize: 13.5, height: 1.4, color: textColor)),
                    const SizedBox(height: 2),
                    Text(item.why, style: TextStyle(fontSize: 11.5, height: 1.3, color: mutedColor)),
                  ],
                ),
              ),
            ],
          ),
        ));
      }
    }

    final column = Column(crossAxisAlignment: CrossAxisAlignment.start, children: children);
    if (!showHeader) return column;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: forceDark ? Colors.white.withValues(alpha: 0.03) : colors.surface2,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: forceDark ? Colors.white.withValues(alpha: 0.08) : colors.border),
      ),
      child: column,
    );
  }
}
