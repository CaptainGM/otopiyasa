import 'package:flutter/material.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:intl/intl.dart';

/// İlanın km başına yakıt maliyeti: ilan, emsal veya tahmini tüketim × ilindeki güncel pompa fiyatı
/// (web'deki FuelCostCard ile aynı veri, bkz. src/lib/fuel-cost.ts).
class FuelCostCard extends StatelessWidget {
  const FuelCostCard({super.key, required this.cost});

  final Map<String, dynamic> cost;

  static String _tl(num value, [int digits = 2]) =>
      NumberFormat.decimalPatternDigits(
        locale: 'tr_TR',
        decimalDigits: digits,
      ).format(value);

  @override
  Widget build(BuildContext context) {
    final perKm = (cost['perKm'] as num?) ?? 0;
    final per100 = (cost['per100Km'] as num?) ?? 0;
    final petrol100 = cost['petrolPer100Km'] as num?;
    final consumption = (cost['consumption'] as num?) ?? 0;
    final priceFuel = cost['priceFuel']?.toString() ?? '';
    final pricePerLiter = (cost['pricePerLiter'] as num?) ?? 0;
    final rating = cost['rating']?.toString();
    final ratingText = cost['ratingText']?.toString();
    final note = cost['note']?.toString();
    // Tüketim ilandan değilse (aynı model ya da sınıf ortalaması) nereden alındığı yazılır.
    final consumptionSource = cost['consumptionSource']?.toString();
    final consumptionLabel = consumptionSource == 'ilan'
        ? 'İlan sayfasındaki ortalama tüketim'
        : consumptionSource == 'model'
        ? 'Emsal araçların tüketim medyanı'
        : 'Tahmini ortalama tüketim';
    final date = DateTime.tryParse(
      cost['priceDate']?.toString() ?? '',
    )?.toLocal();
    final dateText = date == null
        ? ''
        : DateFormat('d MMMM HH:mm', 'tr_TR').format(date);
    final plug = cost['plugIn'] as Map<String, dynamic>?;
    final electric = cost['electric'] as Map<String, dynamic>?;

    // Ucuz/pahalı tonları temadan: açık yeşil ve turuncu aydınlık temada beyaz zeminde okunmuyordu.
    final accent = rating == 'low'
        ? AppColors.of(context).cheap
        : rating == 'high'
        ? AppColors.of(context).pricey
        : AppColors.of(context).faint;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: accent.withValues(alpha: rating == null ? 0.04 : 0.08),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: accent.withValues(alpha: 0.5)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'Yakıt maliyeti',
            style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
          ),
          const SizedBox(height: 2),
          Text(
            electric != null
                ? 'Tahmini elektrik tarifesi'
                : '${cost['place'] ?? ''} pompa fiyatı · ${cost['priceSource'] ?? ''} · $dateText',
            style: TextStyle(fontSize: 11, color: AppColors.of(context).muted),
          ),
          const SizedBox(height: 8),
          Wrap(
            crossAxisAlignment: WrapCrossAlignment.end,
            spacing: 16,
            runSpacing: 4,
            children: [
              Text.rich(
                TextSpan(
                  children: [
                    TextSpan(
                      text: '${_tl(perKm)} ₺',
                      style: TextStyle(
                        fontSize: 24,
                        fontWeight: FontWeight.w900,
                        color: AppTheme.accentTextFor(Theme.of(context).brightness),
                      ),
                    ),
                    TextSpan(
                      text: plug != null || electric != null
                          ? ' / km (evde şarjla)'
                          : ' / km',
                      style: TextStyle(
                        fontSize: 13,
                        color: AppColors.of(context).muted,
                      ),
                    ),
                  ],
                ),
              ),
              Text(
                '100 km: ${_tl(per100, 0)} ₺',
                style: const TextStyle(fontSize: 13),
              ),
              if (petrol100 != null)
                Text(
                  'Benzinle 100 km: ${_tl(petrol100, 0)} ₺',
                  style: TextStyle(fontSize: 12, color: AppColors.of(context).muted),
                ),
            ],
          ),
          if (electric != null)
            ..._electricLines(context, electric, per100, note)
          else if (plug != null)
            ..._plugInLines(
              context,
              plug,
              consumption,
              priceFuel,
              pricePerLiter,
              note,
              consumptionLabel,
              cost['consumptionNote']?.toString(),
            )
          else ...[
            const SizedBox(height: 8),
            Text(
              '$consumptionLabel ${_tl(consumption, 1)} lt/100 km'
              '${cost['consumptionNote'] != null ? ' (${cost['consumptionNote']})' : ''} × $priceFuel ${_tl(pricePerLiter)} ₺/lt'
              '${priceFuel == 'LPG' ? ' (LPG\'de tüketim ~%20 fazla hesaplandı)' : ''}.',
              style: TextStyle(fontSize: 11, color: AppColors.of(context).muted),
            ),
            if (ratingText != null && ratingText.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text(
                ratingText,
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                  color: accent,
                ),
              ),
            ],
            if (note != null && note.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(
                note,
                style: TextStyle(fontSize: 11, color: AppColors.of(context).muted),
              ),
            ],
          ],
        ],
      ),
    );
  }

  /// Elektrikli araç: ilanda kWh yok, sınıfına göre tipik değerle tahmin (bkz. src/lib/fuel-cost.ts, electric).
  List<Widget> _electricLines(
    BuildContext context,
    Map<String, dynamic> electric,
    num per100,
    String? note,
  ) {
    final publicKm = (electric['perKmPublicCharge'] as num?) ?? 0;
    final kwh = (electric['kwhPer100'] as num?) ?? 0;
    final home = (electric['homePricePerKwh'] as num?) ?? 0;
    final pub = (electric['publicPricePerKwh'] as num?) ?? 0;
    return [
      const SizedBox(height: 8),
      Text.rich(
        TextSpan(
          style: const TextStyle(fontSize: 13),
          children: [
            const TextSpan(text: 'Halka açık şarjla '),
            TextSpan(
              text: '${_tl(publicKm)} ₺/km',
              style: const TextStyle(fontWeight: FontWeight.w700),
            ),
          ],
        ),
      ),
      const SizedBox(height: 6),
      Text(
        '${kwh.toStringAsFixed(0)} kWh/100 km × ${_tl(home, 1)} ₺/kWh (ev) = ${_tl(per100, 0)} ₺. '
        'Halka açık AC şarj ~${_tl(pub, 1)} ₺/kWh alındı.',
        style: TextStyle(fontSize: 11, color: AppColors.of(context).muted),
      ),
      if (note != null && note.isNotEmpty) ...[
        const SizedBox(height: 6),
        Text(note, style: TextStyle(fontSize: 11, color: AppColors.of(context).muted)),
      ],
    ];
  }

  /// Şarjlı hibrit: benzin + elektrik dökümü ve diğer senaryolar (bkz. src/lib/fuel-cost.ts, plugIn).
  List<Widget> _plugInLines(
    BuildContext context,
    Map<String, dynamic> plug,
    num consumption,
    String priceFuel,
    num pricePerLiter,
    String? note,
    String consumptionLabel,
    String? consumptionNote,
  ) {
    final publicKm = plug['perKmPublicCharge'] as num?;
    final emptyKm = plug['perKmEmptyBattery'] as num?;
    final fuel100 = (plug['fuelPer100Km'] as num?) ?? 0;
    final electric100 = (plug['electricPer100Km'] as num?) ?? 0;
    final kwh = (plug['electricKwhPer100'] as num?) ?? 0;
    final home = (plug['homePricePerKwh'] as num?) ?? 0;
    final pub = (plug['publicPricePerKwh'] as num?) ?? 0;
    return [
      const SizedBox(height: 8),
      Text.rich(
        TextSpan(
          style: const TextStyle(fontSize: 13),
          children: [
            const TextSpan(text: 'Halka açık şarjla '),
            TextSpan(
              text: '${_tl(publicKm ?? 0)} ₺/km',
              style: const TextStyle(fontWeight: FontWeight.w700),
            ),
            if (emptyKm != null) ...[
              const TextSpan(text: ' · Şarj bitince benzinli gibi '),
              TextSpan(
                text: '${_tl(emptyKm)} ₺/km',
                style: const TextStyle(fontWeight: FontWeight.w700),
              ),
            ],
          ],
        ),
      ),
      const SizedBox(height: 6),
      Text(
        'Benzin: $consumptionLabel ${_tl(consumption, 1)} lt/100 km${consumptionNote == null ? '' : ' ($consumptionNote)'} × $priceFuel ${_tl(pricePerLiter)} ₺/lt = ${_tl(fuel100, 0)} ₺. '
        'Elektrik: ${kwh.toStringAsFixed(0)} kWh/100 km × ${_tl(home, 1)} ₺/kWh (ev) = ${_tl(electric100, 0)} ₺. '
        'Halka açık AC şarj ~${_tl(pub, 1)} ₺/kWh alındı.',
        style: TextStyle(fontSize: 11, color: AppColors.of(context).muted),
      ),
      if (note != null && note.isNotEmpty) ...[
        const SizedBox(height: 6),
        Text(
          '$note Elektrik fiyatları tahminidir (${plug['electricityReviewed'] ?? ''} itibarıyla), pompa fiyatı gibi günlük güncellenmez.',
          style: TextStyle(fontSize: 11, color: AppColors.of(context).muted),
        ),
      ],
    ];
  }
}
