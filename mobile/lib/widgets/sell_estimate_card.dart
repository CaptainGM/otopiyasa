import 'package:flutter/material.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/models/sell_estimate.dart';

/// Satış formundaki piyasa fiyat aralığı. Aralık yalnızca güvenilir olduğunda gösterilir; değilse neden söylenir.
class SellEstimateCard extends StatelessWidget {
  const SellEstimateCard({
    super.key,
    required this.ready,
    required this.loading,
    required this.error,
    required this.estimate,
    required this.damage,
    required this.guard,
  });

  /// Aralık için gerekli alanların hepsi girildi mi.
  final bool ready;
  final bool loading;
  final String? error;
  final SellEstimate? estimate;
  final String? damage;
  final SellPriceGuard guard;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppColors.of(context).surface2,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.of(context).border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'PİYASA FİYAT ARALIĞI',
            style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: AppColors.of(context).muted, letterSpacing: 0.6),
          ),
          const SizedBox(height: 8),
          ..._body(context),
        ],
      ),
    );
  }

  List<Widget> _body(BuildContext context) {
    if (!ready) {
      return [
        Text(
          'Marka, model, yıl, kilometre, yakıt, vites ve hasar durumunu seçince benzer ilanlara göre aralık burada görünür.',
          style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant),
        ),
      ];
    }
    if (loading) {
      return [Text('Benzer ilanlar kontrol ediliyor…', style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant))];
    }
    if (error != null) {
      return [Text(error!, style: TextStyle(color: AppColors.of(context).pricey))];
    }
    final data = estimate;
    if (data == null) return const [];

    final tier = data.tier;
    final children = <Widget>[];
    if (data.confident && tier != null) {
      children.addAll([
        Text(
          '${formatLira(tier.p25)} – ${formatLira(tier.p75)}',
          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 2),
        Text('Orta değer: ${formatLira(tier.median)}', style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
        const SizedBox(height: 4),
        Text(
          '${tier.n} benzer ilana göre · ${tier.label}',
          style: TextStyle(fontSize: 12, color: AppColors.of(context).muted),
        ),
        const SizedBox(height: 4),
        Text(
          'Benzer ilanlar yalnızca hasar durumuna göre ayrılır, boya durumu ayrıca ayrılmaz. Bu bir tahmindir, değer garantisi değildir.',
          style: TextStyle(fontSize: 12, color: AppColors.of(context).muted),
        ),
      ]);
    } else {
      children.add(Text(data.reason, style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)));
      if (damage == 'hasarli') {
        children.add(const SizedBox(height: 4));
        children.add(Text(
          'Hasarlı araçlarda benzer ilan sayısı az olduğu için aralık çoğu zaman çıkmaz.',
          style: TextStyle(fontSize: 12, color: AppColors.of(context).muted),
        ));
      }
    }

    for (final warning in data.warnings) {
      children.add(Padding(
        padding: const EdgeInsets.only(top: 6),
        child: Text(warning, style: TextStyle(fontSize: 12, color: AppColors.of(context).accentText)),
      ));
    }

    if (guard.level == SellGuardLevel.block) {
      children.add(_GuardBox(message: guard.message ?? '', color: AppColors.of(context).pricey, background: AppColors.of(context).pricey.withValues(alpha: 0.12)));
    } else if (guard.level == SellGuardLevel.warn) {
      children.add(_GuardBox(message: guard.message ?? '', color: AppColors.of(context).accentText, background: AppColors.of(context).accentText.withValues(alpha: 0.12)));
    }
    return children;
  }
}

class _GuardBox extends StatelessWidget {
  const _GuardBox({required this.message, required this.color, required this.background});

  final String message;
  final Color color;
  final Color background;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(top: 10),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(color: background, borderRadius: BorderRadius.circular(10)),
      child: Text(message, style: TextStyle(color: color)),
    );
  }
}
