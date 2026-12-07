import 'package:otopiyasa/models/damage_report.dart';
import 'package:otopiyasa/utils/certainty.dart';
import 'package:otopiyasa/utils/relative_time.dart';

/// İlanın harita konumu: kayıtlı koordinat (exact) ya da ilçe/il merkezi (district/province).
class MapPoint {
  const MapPoint({required this.lat, required this.lng, required this.level});

  final double lat;
  final double lng;

  /// exact | district | province
  final String level;

  double get zoom => level == 'province' ? 9 : (level == 'district' ? 12 : 14);

  String get note => level == 'district'
      ? 'Yaklaşık konum: ilçe merkezi'
      : (level == 'province' ? 'Yaklaşık konum: il merkezi' : '');

  static MapPoint? fromJson(Object? json) {
    if (json is! Map<String, dynamic>) return null;
    final lat = (json['lat'] as num?)?.toDouble();
    final lng = (json['lng'] as num?)?.toDouble();
    if (lat == null || lng == null) return null;
    return MapPoint(lat: lat, lng: lng, level: json['level']?.toString() ?? 'district');
  }
}

/// Favorilenmiş ama artık yayında olmayan (satılmış/kaldırılmış) ilanın en az görünümü: yalnızca başlık ve
/// küçük fotoğraf. Fiyat/açıklama/bağlantı yoktur; ilan sayfası açılmaz.
class UnavailableFavorite {
  const UnavailableFavorite({
    required this.id,
    required this.title,
    required this.brand,
    required this.model,
    required this.year,
    required this.imageUrl,
    required this.status,
  });

  final String id;
  final String title;
  final String brand;
  final String model;
  final int year;
  final String imageUrl;

  /// removed | sold
  final String status;

  String get statusLabel => status == 'sold' ? 'Satıldı' : 'İlan kaldırıldı';

  factory UnavailableFavorite.fromJson(Map<String, dynamic> json) => UnavailableFavorite(
        id: json['_id']?.toString() ?? '',
        title: json['title']?.toString() ?? '',
        brand: json['brand']?.toString() ?? '',
        model: json['model']?.toString() ?? '',
        year: (json['year'] as num?)?.toInt() ?? 0,
        imageUrl: json['imageUrl']?.toString() ?? '',
        status: json['status']?.toString() ?? 'removed',
      );
}

/// Favori listesi: varsayılan "Favori Listem" (`id == 'default'`, silinemez) ya da kullanıcının kendi listesi (ör. "SUV").
/// Bir ilan aynı anda yalnızca tek listededir.
class FavoriteList {
  const FavoriteList({required this.id, required this.name, required this.carIds});

  static const defaultId = 'default';

  final String id;
  final String name;
  final List<String> carIds;

  bool get isDefault => id == defaultId;

  bool contains(String carId) => carIds.contains(carId);

  factory FavoriteList.fromJson(Map<String, dynamic> json) => FavoriteList(
        id: json['id']?.toString() ?? '',
        name: json['name']?.toString() ?? '',
        carIds: (json['carIds'] as List<dynamic>? ?? const []).map((e) => e.toString()).toList(),
      );

  static List<FavoriteList> parseAll(dynamic raw) =>
      (raw as List<dynamic>? ?? const []).whereType<Map<String, dynamic>>().map(FavoriteList.fromJson).toList();
}

/// Favori bir ilanın kişisel notu ve fiyat bildirimi tercihi. Kaydı olmayan favori "her düşüşte, e-posta + bildirim" demektir.
class FavoriteMeta {
  const FavoriteMeta({
    this.note = '',
    this.alertMode = 'any',
    this.alertBelow,
    this.alertEmail = true,
    this.alertPush = true,
  });

  final String note;

  /// any: her fiyat düşüşünde, below: hedef fiyatın altına düşünce, off: bildirim yok.
  final String alertMode;
  final int? alertBelow;
  final bool alertEmail;
  final bool alertPush;

  factory FavoriteMeta.fromJson(Map<String, dynamic> json) => FavoriteMeta(
        note: json['note']?.toString() ?? '',
        alertMode: json['alertMode']?.toString() ?? 'any',
        alertBelow: (json['alertBelow'] as num?)?.toInt(),
        alertEmail: json['alertEmail'] != false,
        alertPush: json['alertPush'] != false,
      );

  static Map<String, FavoriteMeta> parseMap(dynamic raw) {
    final out = <String, FavoriteMeta>{};
    if (raw is Map) {
      raw.forEach((key, value) {
        if (value is Map<String, dynamic>) out[key.toString()] = FavoriteMeta.fromJson(value);
      });
    }
    return out;
  }

  /// Bildirim ayarının tek satırlık özeti.
  String get alertSummary {
    if (alertMode == 'off') return 'Bildirim kapalı';
    final channels = [if (alertEmail) 'e-posta', if (alertPush) 'mobil'].join(' + ');
    final when = alertMode == 'below' && alertBelow != null ? '${_money(alertBelow!)} ₺ altına düşünce' : 'Her fiyat düşüşünde';
    return '$when · $channels';
  }

  static String moneyText(int value) => _money(value);

  static String _money(int value) {
    final digits = value.toString();
    final buffer = StringBuffer();
    for (var i = 0; i < digits.length; i++) {
      if (i > 0 && (digits.length - i) % 3 == 0) buffer.write('.');
      buffer.write(digits[i]);
    }
    return buffer.toString();
  }
}

class FavoritesResult {
  const FavoritesResult({
    required this.available,
    required this.unavailable,
    this.lists = const [],
    this.meta = const {},
  });

  final List<CarListing> available;
  final List<UnavailableFavorite> unavailable;
  final List<FavoriteList> lists;
  final Map<String, FavoriteMeta> meta;
}

/// Benzer ilanların medyanı: seçilen kademenin (paket → tam → donanım → km → aile) emsal medyanı, emsal sayısı ve ölçüt
/// (bkz. src/lib/price-scale.ts). Web karşılaştırmasındaki "Benzer ilan medyanı" ile aynı sayı.
class SimilarPrice {
  const SimilarPrice({required this.median, required this.n, required this.label});

  final int median;
  final int n;
  final String label;

  static SimilarPrice? tryParse(dynamic raw) {
    if (raw is! Map) return null;
    final median = (raw['median'] as num?)?.toInt();
    final n = (raw['n'] as num?)?.toInt();
    if (median == null || median <= 0 || n == null || n <= 0) return null;
    return SimilarPrice(median: median, n: n, label: raw['label']?.toString() ?? '');
  }
}

class PricePoint {
  PricePoint({required this.price, required this.recordedAt});

  final int price;
  final DateTime recordedAt;

  factory PricePoint.fromJson(Map<String, dynamic> json) {
    return PricePoint(
      price: (json['price'] as num?)?.toInt() ?? 0,
      recordedAt:
          DateTime.tryParse(json['recordedAt'] as String? ?? '') ?? DateTime.now(),
    );
  }
}

class PriceBin {
  const PriceBin({required this.label, required this.count, required this.isCurrent});

  final String label;
  final int count;
  final bool isCurrent;

  factory PriceBin.fromJson(Map<String, dynamic> json) => PriceBin(
        label: json['label']?.toString() ?? '',
        count: (json['count'] as num?)?.toInt() ?? 0,
        isCurrent: json['isCurrent'] == true,
      );
}

class PriceAnomaly {
  const PriceAnomaly({required this.z, required this.pctFromMean, required this.label, required this.sampleCount});

  final double z;
  final int pctFromMean;

  /// ucuz | pahali
  final String? label;
  final int sampleCount;

  factory PriceAnomaly.fromJson(Map<String, dynamic> json) => PriceAnomaly(
        z: (json['z'] as num?)?.toDouble() ?? 0,
        pctFromMean: (json['pctFromMean'] as num?)?.toInt() ?? 0,
        label: json['label'] as String?,
        sampleCount: (json['sampleCount'] as num?)?.toInt() ?? 0,
      );
}

class DamagePart {
  const DamagePart({required this.name, required this.state});

  final String name;

  /// Değişmiş | Boyanmış | Lokal Boyanmış | Orijinal
  final String state;

  factory DamagePart.fromJson(Map<String, dynamic> json) => DamagePart(
        name: json['name']?.toString() ?? '',
        state: json['state']?.toString() ?? '',
      );
}

/// İlan kalitesi (bilgi tamlığı, 0–100) ve kalemleri. Puanı sunucu hesaplar (ilan detay yanıtı); uygulama yeniden hesaplamaz.
class ListingCompleteness {
  const ListingCompleteness({required this.score, required this.items});

  final int score;
  final List<CompletenessItem> items;

  static ListingCompleteness? fromJson(Object? json) {
    if (json is! Map<String, dynamic>) return null;
    final score = (json['score'] as num?)?.toInt();
    if (score == null) return null;
    return ListingCompleteness(
      score: score,
      items: (json['items'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(CompletenessItem.fromJson)
          .toList(),
    );
  }
}

class CompletenessItem {
  const CompletenessItem({required this.label, required this.earned, required this.max, required this.note});

  final String label;
  final int earned;
  final int max;
  final String note;

  factory CompletenessItem.fromJson(Map<String, dynamic> json) => CompletenessItem(
        label: json['label'] as String? ?? '',
        earned: (json['earned'] as num?)?.toInt() ?? 0,
        max: (json['max'] as num?)?.toInt() ?? 0,
        note: json['note'] as String? ?? '',
      );
}


class TechnicalSpecs {
  const TechnicalSpecs({
    this.acceleration,
    this.topSpeed,
    this.torque,
    this.trunkCapacity,
    this.fuelTank,
    this.curbWeight,
    this.specSource,
    this.fieldSource = const {},
  });

  final double? acceleration;
  final int? topSpeed;
  final int? torque;
  final int? trunkCapacity;
  final String? fuelTank;
  final int? curbWeight;
  final String? specSource;

  /// Alan bazında kaynak (acceleration, topSpeed, torque, trunkCapacity, fuelTank, curbWeight → 'listing' | 'equivalent' |
  /// 'web' | 'catalog' | 'derived'); eski sunucuda boş, o zaman [specSource] geçerli.
  final Map<String, String> fieldSource;

  /// Değer kesin mi (ilanın kendisi, eşdeğer ilanlar ya da marka resmi sitesi)? Değilse "~" ile yazılır.
  bool isCertain(String field) => isCertainSpecSource(fieldSource[field], specSource);

  factory TechnicalSpecs.fromJson(Map<String, dynamic> json) => TechnicalSpecs(
        acceleration: (json['acceleration'] as num?)?.toDouble(),
        topSpeed: (json['topSpeed'] as num?)?.toInt(),
        torque: (json['torque'] as num?)?.toInt(),
        trunkCapacity: (json['trunkCapacity'] as num?)?.toInt(),
        fuelTank: json['fuelTank']?.toString(),
        curbWeight: (json['curbWeight'] as num?)?.toInt(),
        specSource: json['specSource']?.toString(),
        fieldSource: {
          if (json['fieldSource'] is Map)
            for (final e in (json['fieldSource'] as Map).entries)
              if (e.value != null) e.key.toString(): e.value.toString(),
        },
      );
}

class EquipmentItem {
  const EquipmentItem({
    required this.id,
    required this.name,
    required this.present,
    this.status,
    this.source,
    this.packageShare,
  });

  final String id;
  final String name;
  final bool present;

  /// 'var' | 'yok' | 'bilinmiyor' (hiçbir dayanak yok). Eski yanıtlarda yoktur; yalnızca [present] kullanılır.
  final String? status;

  /// Dayanak: 'ilan' (ilanın kendi metni, kesin), 'mevzuat' (yasal zorunluluk, kesin), 'paket' (aynı paketteki ilanların
  /// payı), 'kural' (paket adı/dönem kuralı). Eski sunucuda yok: o zaman düz gösterilir.
  final String? source;

  /// Aynı paketteki (model yılı ±1) ilanların bu donanımı yazma payı (0-1).
  final double? packageShare;

  /// Kesin değil (paket payı ya da kural): "~" ile soluk gösterilir.
  bool get isEstimate => !isCertainEquipmentSource(source);

  factory EquipmentItem.fromJson(Map<String, dynamic> json) => EquipmentItem(
        id: json['id']?.toString() ?? '',
        name: json['name']?.toString() ?? '',
        present: json['present'] == true,
        status: json['status']?.toString(),
        source: json['source']?.toString(),
        packageShare: (json['packageShare'] as num?)?.toDouble(),
      );
}

class EquipmentCategory {
  const EquipmentCategory({
    required this.id,
    required this.title,
    required this.items,
  });

  final String id;
  final String title;
  final List<EquipmentItem> items;

  factory EquipmentCategory.fromJson(Map<String, dynamic> json) => EquipmentCategory(
        id: json['id']?.toString() ?? '',
        title: json['title']?.toString() ?? '',
        items: (json['items'] as List<dynamic>? ?? const [])
            .whereType<Map<String, dynamic>>()
            .map(EquipmentItem.fromJson)
            .toList(),
      );
}

class CarListing {
  CarListing({
    required this.id,
    required this.title,
    required this.brand,
    required this.model,
    required this.year,
    required this.price,
    required this.mileage,
    required this.city,
    required this.description,
    required this.imageUrl,
    this.images = const [],
    required this.sourceSite,
    required this.listingUrl,
    this.marketAvgPrice,
    this.fairPrice,
    this.fairSample,
    this.similarPrice,
    this.marketListingCount,
    this.marketFamilyLabel,
    this.priceVsMarket,
    this.fuelType = 'Bilinmiyor',
    this.transmission = 'Bilinmiyor',
    this.bodyType = 'Otomobil',
    this.color = '',
    this.engineSize,
    this.horsepower,
    this.horsepowerRange,
    this.horsepowerFilled = false,
    this.drivetrain = '',
    this.avgFuelConsumption = '',
    this.listingDate = '',
    this.createdAt,
    this.priceHistory = const [],
    this.address = '',
    this.status = 'active',
    this.lastVerifiedAt,
    this.removedAt,
    this.removedReason = '',
    this.viewCount = 0,
    this.favoriteCount = 0,
    this.priceBins = const [],
    this.segmentLabel = '',
    this.anomaly,
    this.paintChange = '',
    this.damageFlag = false,
    this.damageParts = const [],
    this.viewDamageParts,
    this.damagePartsFromDescription = false,
    this.descDamageSummary = '',
    this.similarCars = const [],
    this.similarTotal,
    this.mapPoint,
    this.quality,
    this.technicalSpecs,
    this.equipmentCategories = const [],
    this.checklist = const [],
    this.shareText,
  });

  final String id;
  final String title;
  final String brand;
  final String model;
  final int year;
  final int price;
  final int mileage;
  final String city;
  final String description;
  final String imageUrl;
  final List<String> images;
  final String sourceSite;
  final String listingUrl;
  final int? marketAvgPrice;

  /// Adil piyasa değeri (model yılı, km, hasar, donanıma göre) ve dayandığı emsal sayısı — web ilan sayfasındaki
  /// fiyat analiziyle aynı sayı. Gösterge ve "ucuz/pahalı" yorumu buna göre yapılır.
  final int? fairPrice;
  final int? fairSample;

  /// Benzer ilanların medyanı (aynı paket/motor, yakın yıl ve km, aynı hasar durumu; web karşılaştırmasıyla aynı). Yalnız
  /// /api/compare doldurur; yoksa null.
  final SimilarPrice? similarPrice;
  final int? marketListingCount;

  /// Doluysa piyasa ortalaması aynı yılın tüm donanımlarından hesaplandı ("Corolla").
  final String? marketFamilyLabel;
  final int? priceVsMarket;
  final String fuelType;
  final String transmission;
  final String bodyType;
  final String color;
  final double? engineSize;
  final int? horsepower;

  /// Kaynağın beygir aralığı ([alt, üst]; "50 HP'ye kadar" → [0, 50]); tam değerde null.
  final List<int>? horsepowerRange;

  /// Beygir sürüm adından ya da aynı marka/model/motordaki başka ilanlardan dolduruldu (tam değer, kesin).
  final bool horsepowerFilled;

  /// Ekrandaki beygir ("110 HP", "101–125 HP", "50 HP'ye kadar"); bilinmiyorsa null. Web ile aynı kural.
  String? get horsepowerLabel => horsepowerText(
        sourceSite: sourceSite,
        horsepower: horsepower,
        horsepowerRange: horsepowerRange,
        horsepowerFilled: horsepowerFilled,
      );
  final String drivetrain;
  final String avgFuelConsumption;

  /// Kaynak sitedeki ilan tarihi (metin, ör. "19 Eylül 2026"); bilinmiyorsa boş.
  final String listingDate;

  /// İlanın sistemimize ilk girdiği an; hiç yeniden doğrulanmamış ilanda son kontrol yerine geçer.
  final DateTime? createdAt;
  final List<PricePoint> priceHistory;
  final String address;

  /// active | sold | removed — eski kayıtlarda alan yok, "active" varsayılır.
  final String status;

  /// Kaynağa gidilip ilanın yayında olduğunun son teyit edildiği an (yoksa null).
  final DateTime? lastVerifiedAt;

  /// Kaynaktan kaldırıldığı için arşive taşındığı an (yalnızca arşivdeki ilanlarda).
  final DateTime? removedAt;
  final String removedReason;
  final int viewCount;
  final int favoriteCount;
  final List<PriceBin> priceBins;
  final String segmentLabel;
  final PriceAnomaly? anomaly;
  final String paintChange;
  final bool damageFlag;
  final List<DamagePart> damageParts;

  /// Hasar şemasında gösterilecek parçalar (ilan detay yanıtı, sunucunun effectiveDamageParts sonucu): kaynak şeması boşsa (eski
  /// kayıtlar) açıklamadan okunan parçalar. Eski sunucu yanıtında yoksa null.
  final List<DamagePart>? viewDamageParts;
  final bool damagePartsFromDescription;

  /// Açıklamadan okunan boya/değişen özeti ("1 değişen, 2 boyalı"); kaynak boşsa ya da işaretlenmemişse bu gösterilir.
  final String descDamageSummary;
  final List<CarListing> similarCars;

  /// Etkin boya/değişen özeti — web'deki effectivePaintChange ile aynı kural: kaynak bilgi vermiyorsa açıklamadaki özet;
  /// kaynak "Tamamı orjinal" diyor ama açıklama işlem bildiriyorsa açıklama kazanır (satıcı şemayı işaretlememiş).
  String get effectivePaintChange {
    if (descDamageSummary.isEmpty) return paintChange;
    final source = parseDamageReport(paintChange);
    if (source.unknown) return descDamageSummary;
    if (source.allOriginal && descDamageSummary != 'Tamamı orjinal') return descDamageSummary;
    return paintChange;
  }

  /// Açıklama özeti kazandıysa kaynağın parça şeması gösterilmez (çelişki olmasın).
  bool get paintFromDescription => effectivePaintChange != paintChange;

  /// Benzer ilanların toplamı (ilan detayı ilk sayfayı taşır; kalanı /api/cars/:id/similar ile sayfa sayfa gelir).
  final int? similarTotal;

  /// Haritada gösterilecek konum (yalnızca ilan detay yanıtında gelir).
  final MapPoint? mapPoint;
  /// İlan kalitesi: yalnızca yayındaki ilanın detay yanıtında gelir; liste kartlarında null.
  final ListingCompleteness? quality;
  final TechnicalSpecs? technicalSpecs;
  final List<EquipmentCategory> equipmentCategories;

  /// Satıcıya / eksperde sorulacaklar (yalnızca ilan detay yanıtında; web ilan sayfasıyla aynı kurallar).
  final List<ChecklistItem> checklist;

  /// Paylaşım özeti (fiyat, piyasa konumu, km, yakıt, vites, şehir, hasar özeti + bağlantı); eski sunucuda null.
  final String? shareText;

  bool get isActive => status == 'active';

  /// "Kaynakta son kontrol: 3 saat önce" satırı; üye ilanlarında ve arşivde yok.
  /// Hiç yeniden doğrulanmamış ilanda son kontrol, ilanın kaynakta ilk görüldüğü andır.
  String get verifiedLabel {
    final checked = lastVerifiedAt ?? createdAt;
    if (sourceSite == 'user' || !isActive || checked == null) return '';
    return 'Kaynakta son kontrol: ${relativeTimeTr(checked)}';
  }

  String get statusLabel {
    switch (status) {
      case 'sold':
        return 'Satıldı';
      case 'removed':
        return 'Kaynaktan kaldırıldı';
      default:
        return '';
    }
  }

  factory CarListing.fromJson(Map<String, dynamic> json) {
    final features = json['features'] as Map<String, dynamic>? ?? {};
    return CarListing(
      id: json['_id'] as String,
      title: json['title'] as String? ?? '',
      brand: json['brand'] as String? ?? '',
      model: json['model'] as String? ?? '',
      year: (json['year'] as num?)?.toInt() ?? 0,
      price: (json['price'] as num?)?.toInt() ?? 0,
      mileage: (json['mileage'] as num?)?.toInt() ?? 0,
      city: json['city'] as String? ?? '',
      description: json['description'] as String? ?? '',
      imageUrl: json['imageUrl'] as String? ?? '',
      images: (json['images'] as List<dynamic>? ?? [])
          .map((e) => e.toString())
          .where((e) => e.isNotEmpty)
          .toList(),
      sourceSite: json['sourceSite'] as String? ?? 'demo',
      listingUrl: json['listingUrl'] as String? ?? '',
      marketAvgPrice: (json['marketAvgPrice'] as num?)?.toInt(),
      fairPrice: (json['fairPrice'] as num?)?.toInt(),
      fairSample: (json['fairSample'] as num?)?.toInt(),
      similarPrice: SimilarPrice.tryParse(json['similarPrice']),
      marketListingCount: (json['marketListingCount'] as num?)?.toInt(),
      marketFamilyLabel: json['marketScope'] == 'family' ? json['marketFamilyLabel'] as String? : null,
      priceVsMarket: (json['priceVsMarket'] as num?)?.toInt(),
      fuelType: features['fuelType'] as String? ?? 'Bilinmiyor',
      transmission: features['transmission'] as String? ?? 'Bilinmiyor',
      bodyType: features['bodyType'] as String? ?? 'Otomobil',
      color: features['color'] as String? ?? '',
      engineSize: (features['engineSize'] as num?)?.toDouble(),
      horsepower: (features['horsepower'] as num?)?.toInt(),
      horsepowerRange: features['horsepowerRange'] is List
          ? [for (final v in features['horsepowerRange'] as List) if (v is num) v.toInt()]
          : null,
      horsepowerFilled: features['filledFrom'] is Map &&
          ((features['filledFrom'] as Map)['horsepower']?.toString() ?? '').isNotEmpty,
      drivetrain: features['drivetrain'] as String? ?? '',
      avgFuelConsumption: features['avgFuelConsumption']?.toString() ?? '',
      listingDate: json['listingDate'] as String? ?? '',
      createdAt: DateTime.tryParse(json['createdAt']?.toString() ?? ''),
      priceHistory: (json['priceHistory'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(PricePoint.fromJson)
          .toList(),
      address: json['address'] as String? ?? '',
      status: json['status'] as String? ?? 'active',
      lastVerifiedAt: DateTime.tryParse(json['lastVerifiedAt']?.toString() ?? ''),
      removedAt: DateTime.tryParse(json['removedAt']?.toString() ?? ''),
      removedReason: json['removedReason'] as String? ?? '',
      viewCount: (json['viewCount'] as num?)?.toInt() ?? 0,
      favoriteCount: (json['favoriteCount'] as num?)?.toInt() ?? 0,
      priceBins: (json['priceBins'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(PriceBin.fromJson)
          .toList(),
      segmentLabel: json['segmentLabel'] as String? ?? '',
      anomaly: json['anomaly'] is Map<String, dynamic>
          ? PriceAnomaly.fromJson(json['anomaly'] as Map<String, dynamic>)
          : null,
      paintChange: json['paintChange'] as String? ?? '',
      damageFlag: json['damageFlag'] == true,
      damageParts: (json['damageParts'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(DamagePart.fromJson)
          .toList(),
      viewDamageParts: json['damagePartsView'] is Map<String, dynamic>
          ? (((json['damagePartsView'] as Map<String, dynamic>)['parts'] as List<dynamic>?) ?? [])
              .whereType<Map<String, dynamic>>()
              .map(DamagePart.fromJson)
              .toList()
          : null,
      damagePartsFromDescription: json['damagePartsView'] is Map<String, dynamic> &&
          (json['damagePartsView'] as Map<String, dynamic>)['fromDescription'] == true,
      descDamageSummary: json['descDamage'] is Map<String, dynamic>
          ? ((json['descDamage'] as Map<String, dynamic>)['summary'] as String? ?? '')
          : '',
      similarCars: (json['similarCars'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(CarListing.fromJson)
          .toList(),
      similarTotal: (json['similarTotal'] as num?)?.toInt(),
      mapPoint: MapPoint.fromJson(json['mapPoint']),
      quality: ListingCompleteness.fromJson(json['quality']),
      technicalSpecs: json['technicalSpecs'] is Map<String, dynamic>
          ? TechnicalSpecs.fromJson(json['technicalSpecs'] as Map<String, dynamic>)
          : null,
      equipmentCategories: (json['equipmentCategories'] as List<dynamic>? ?? const [])
          .whereType<Map<String, dynamic>>()
          .map(EquipmentCategory.fromJson)
          .toList(),
      checklist: ChecklistItem.listFrom(json['checklist']),
      shareText: json['shareText'] as String?,
    );
  }
}

/// "Satıcıya sor" / "Eksperde kontrol ettir" / "Kendin kontrol et" maddesi; [why] maddeyi tetikleyen ilan bilgisi.
class ChecklistItem {
  const ChecklistItem({required this.id, required this.who, required this.text, required this.why});

  final String id;

  /// satici | eksper | kendin
  final String who;
  final String text;
  final String why;

  static const Map<String, String> audienceLabels = {
    'satici': 'Satıcıya sor',
    'eksper': 'Eksperde kontrol ettir',
    'kendin': 'Kendin kontrol et',
  };

  static List<ChecklistItem> listFrom(dynamic raw) => (raw as List<dynamic>? ?? const [])
      .whereType<Map<String, dynamic>>()
      .map((m) => ChecklistItem(
            id: m['id']?.toString() ?? '',
            who: m['who']?.toString() ?? 'satici',
            text: m['text']?.toString() ?? '',
            why: m['why']?.toString() ?? '',
          ))
      .where((i) => i.text.isNotEmpty)
      .toList();
}

class CarsResponse {
  CarsResponse({
    required this.items,
    required this.total,
    required this.page,
    required this.totalPages,
  });

  final List<CarListing> items;
  final int total;
  final int page;
  final int totalPages;

  factory CarsResponse.fromJson(Map<String, dynamic> json) {
    final items = (json['items'] as List<dynamic>? ?? [])
        .map((item) => CarListing.fromJson(item as Map<String, dynamic>))
        .toList();
    return CarsResponse(
      items: items,
      total: (json['total'] as num?)?.toInt() ?? 0,
      page: (json['page'] as num?)?.toInt() ?? 1,
      totalPages: (json['totalPages'] as num?)?.toInt() ?? 1,
    );
  }
}

/// "Haftanın fırsatları" şeridi: fırsat ilanlar etiketleriyle ve toplam fırsat sayısı.
class DealsResult {
  const DealsResult({required this.items, required this.total});

  final List<({CarListing car, String label})> items;
  final int total;
}
