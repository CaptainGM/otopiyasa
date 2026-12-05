import 'package:otopiyasa/models/car.dart';

/// RADAR — kriterine uyan ilan siteye düşünce bildirim gönderen kayıtlı arama (web: /radar, sunucu: src/lib/radar.ts).
///
/// [kind] "radar" ise yeni ilan / fiyatı düşen ilan yakalar; "avg" ise model ailesinin piyasa ortalaması hedefin
/// altına inince haber veren ortalama fiyat alarmıdır.
class Radar {
  const Radar({
    required this.id,
    required this.kind,
    required this.name,
    required this.label,
    required this.filters,
    required this.targetAvgPrice,
    required this.notifyPush,
    required this.notifyEmail,
    required this.includePriceDrops,
    required this.active,
    required this.hitCount,
    required this.lastHitAt,
  });

  final String id;
  final String kind;
  final String name;
  final String label;
  final Map<String, dynamic> filters;
  final int? targetAvgPrice;
  final bool notifyPush;
  final bool notifyEmail;
  final bool includePriceDrops;
  final bool active;
  final int hitCount;
  final DateTime? lastHitAt;

  bool get isAverage => kind == 'avg';

  factory Radar.fromJson(Map<String, dynamic> json) {
    final filters = json['filters'] is Map<String, dynamic> ? json['filters'] as Map<String, dynamic> : <String, dynamic>{};
    final brand = json['brand']?.toString() ?? '';
    final model = json['model']?.toString() ?? '';
    // Eski sunucu yanıtı (filters/label yok): marka + model + üst fiyattan ad üretilir.
    final fallbackLabel = [brand, model].where((s) => s.isNotEmpty).join(' ');
    return Radar(
      id: (json['_id'] ?? json['id'])?.toString() ?? '',
      kind: json['kind']?.toString() ?? ((json['targetAvgPrice'] as num?) != null ? 'avg' : 'radar'),
      name: json['name']?.toString() ?? '',
      label: (json['label']?.toString().isNotEmpty ?? false) ? json['label'].toString() : fallbackLabel,
      filters: filters.isNotEmpty
          ? filters
          : {
              if (brand.isNotEmpty) 'brand': brand,
              if (model.isNotEmpty) 'model': model,
              if (json['maxPrice'] is num) 'priceMax': json['maxPrice'],
            },
      targetAvgPrice: (json['targetAvgPrice'] as num?)?.toInt(),
      notifyPush: json['notifyPush'] != false,
      notifyEmail: json['notifyEmail'] == true,
      includePriceDrops: json['includePriceDrops'] != false,
      active: json['active'] != false,
      hitCount: (json['hitCount'] as num?)?.toInt() ?? 0,
      lastHitAt: DateTime.tryParse(json['lastHitAt']?.toString() ?? ''),
    );
  }

  Radar copyWith({bool? active, bool? notifyPush, bool? notifyEmail, bool? includePriceDrops}) => Radar(
        id: id,
        kind: kind,
        name: name,
        label: label,
        filters: filters,
        targetAvgPrice: targetAvgPrice,
        notifyPush: notifyPush ?? this.notifyPush,
        notifyEmail: notifyEmail ?? this.notifyEmail,
        includePriceDrops: includePriceDrops ?? this.includePriceDrops,
        active: active ?? this.active,
        hitCount: hitCount,
        lastHitAt: lastHitAt,
      );
}

/// Radarın yakaladığı bir ilan.
class RadarHit {
  const RadarHit({required this.kind, required this.oldPrice, required this.at, required this.car});

  /// "new" (yeni ilan) ya da "price" (fiyatı düşüp kritere giren ilan).
  final String kind;
  final int? oldPrice;
  final DateTime? at;
  final CarListing car;

  static RadarHit? fromJson(Map<String, dynamic> json) {
    final car = json['car'];
    if (car is! Map<String, dynamic>) return null;
    return RadarHit(
      kind: json['kind']?.toString() == 'price' ? 'price' : 'new',
      oldPrice: (json['oldPrice'] as num?)?.toInt(),
      at: DateTime.tryParse(json['at']?.toString() ?? ''),
      car: CarListing.fromJson(car),
    );
  }
}

/// Radar formunun canlı önizlemesi: şu an uyan ve son 7 günde düşen ilan sayısı.
class RadarPreview {
  const RadarPreview({required this.ok, this.error, this.active, this.lastWeek});

  final bool ok;
  final String? error;
  final int? active;
  final int? lastWeek;

  factory RadarPreview.fromJson(Map<String, dynamic> json) => RadarPreview(
        ok: json['ok'] == true,
        error: json['error']?.toString(),
        active: (json['active'] as num?)?.toInt(),
        lastWeek: (json['lastWeek'] as num?)?.toInt(),
      );
}
