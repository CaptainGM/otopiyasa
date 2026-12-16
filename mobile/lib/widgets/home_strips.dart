import 'package:flutter/material.dart';
import 'package:intl/intl.dart' hide TextDirection;
import 'package:otopiyasa/models/car.dart';
import 'package:otopiyasa/screens/detail_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/screens/nearby_screen.dart';
import 'package:otopiyasa/screens/photo_viewer_screen.dart';
import 'package:otopiyasa/screens/search_results_screen.dart';
import 'package:otopiyasa/services/recently_viewed_store.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/car_headline.dart';
import 'package:otopiyasa/utils/tr_text.dart';
import 'package:otopiyasa/widgets/listing_image.dart';

final _money = NumberFormat.currency(locale: 'tr_TR', symbol: '₺', decimalDigits: 0);

/// Şerit kartının iç genişliği (168 kart − 2×10 iç boşluk).
const _miniTextWidth = 148.0;

/// İki satırlık başlıkta denenen yazı boyutları (özgün boyuta oran). Büyük yazı tipi ayarında (1,3×) "Volkswagen Tayron 1.5 e-TSI
/// R Line" %90'da iki satıra sığmıyor, "…" ile kesiliyordu; sığana kadar küçülür.
const _miniTwoLineScales = [0.9, 0.84, 0.78, 0.72];

/// Marka model başlığı "…" ile kesilmez ("Ford Tourneo Cust…" oluyordu): önce tek satıra sığacak kadar küçülür (en çok
/// %80'e), yine sığmazsa iki satıra sarar (gerekirse biraz daha küçülerek). Şerit yüksekliği iki satıra göre ayrıldı (bkz. _stripShell).
Widget _miniTitle(BuildContext context, String text, TextStyle style) {
  final base = DefaultTextStyle.of(context).style.merge(style);
  final scaler = MediaQuery.textScalerOf(context);
  final painter = TextPainter(text: TextSpan(text: text, style: base), textDirection: TextDirection.ltr, textScaler: scaler, maxLines: 1)
    ..layout();
  final width = painter.width;
  if (width <= _miniTextWidth) {
    painter.dispose();
    return Text(text, maxLines: 1, softWrap: false, style: style);
  }
  final size = style.fontSize ?? 14;
  final scale = _miniTextWidth / width * 0.97;
  if (scale >= 0.8) {
    painter.dispose();
    return Text(text, maxLines: 1, softWrap: false, style: style.copyWith(fontSize: size * scale));
  }
  var twoLine = style.copyWith(fontSize: size * _miniTwoLineScales.last, height: 1.15);
  painter.maxLines = 2;
  for (final factor in _miniTwoLineScales) {
    final candidate = style.copyWith(fontSize: size * factor, height: 1.15);
    painter
      ..text = TextSpan(text: text, style: base.merge(candidate))
      ..layout(maxWidth: _miniTextWidth);
    if (!painter.didExceedMaxLines) {
      twoLine = candidate;
      break;
    }
  }
  painter.dispose();
  return Text(text, maxLines: 2, overflow: TextOverflow.ellipsis, style: twoLine);
}

/// Şerit kartı — web'deki MiniCarCard ile aynı düzen: fotoğraf + etiket, yıl / şehir, marka model, fiyat.
Widget _miniCard(BuildContext context, CarListing car, {String? badge, bool cheap = false}) {
  final c = AppColors.of(context);
  final onSurface = Theme.of(context).colorScheme.onSurface;
  return GestureDetector(
    onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => DetailScreen(carId: car.id, initialCar: car))),
    child: Container(
      width: 168,
      margin: const EdgeInsets.only(right: 10),
      decoration: BoxDecoration(
        color: Theme.of(context).cardTheme.color,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: c.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Stack(
            children: [
              GestureDetector(
                behavior: HitTestBehavior.opaque,
                // Fotoğrafa dokunmak büyütür; kartın geri kalanı ilanı açar.
                onTap: () => openPhotoViewer(context, [car.imageUrl, ...car.images]),
                child: AspectRatio(
                  aspectRatio: 16 / 10,
                  // İlk fotoğraf kaynakta silinmişse ilanın diğer fotoğrafı denenir.
                  child: ListingImage(url: car.imageUrl, fallbacks: car.images, cacheWidth: 480),
                ),
              ),
              if (badge != null)
                Positioned(
                  left: 6,
                  top: 6,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 4),
                    decoration: BoxDecoration(
                      color: cheap ? const Color(0xFF0F9D63) : Colors.black.withValues(alpha: 0.66),
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Text(badge, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: Colors.white, fontFeatures: [FontFeature.tabularFigures()])),
                  ),
                ),
            ],
          ),
          // Fiyat kartın altına yaslanır (ana listedeki kart gibi): başlığı tek satır olan kartla iki satır olanın fiyatı aynı
          // hizada durur, tek satırlı kartta boşluk fiyatın altında kalmaz.
          Expanded(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(10, 8, 10, 10),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // "2019 / AFYONKARAHİSAR" gibi uzun il adları kesilmez, küçülür.
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: Alignment.centerLeft,
                    child: Text(trUpper('${car.year}  /  ${car.city}'), style: AppText.eyebrow(context, size: 9)),
                  ),
                  const SizedBox(height: 3),
                  _miniTitle(context, carHeadline(title: car.title, brand: car.brand, model: car.model), AppText.display(size: 13.5)),
                  const SizedBox(height: 4),
                  const Spacer(),
                  Text(_money.format(car.price), style: AppText.num(size: 15, weight: FontWeight.w600, color: onSurface)),
                ],
              ),
            ),
          ),
        ],
      ),
    ),
  );
}

Widget _stripShell(
  BuildContext context, {
  required String eyebrow,
  required String title,
  required List<Widget> children,
  Widget? action,
}) {
  return Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Row(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(trUpper(eyebrow), style: AppText.eyebrow(context)),
                const SizedBox(height: 2),
                Text(title, style: AppText.display(size: 18)),
              ],
            ),
          ),
          ?action,
        ],
      ),
      const SizedBox(height: 10),
      SizedBox(
        // Başlık iki satıra sarabildiği için 190'dan 202'ye çıktı (bkz. _miniTitle). Yazı bölümü (~72 dp) büyük yazı tipi
        // ayarında büyür; fotoğraf (105 dp) ve boşluklar sabit kalır.
        height: 202 + (MediaQuery.textScalerOf(context).scale(14) / 14 - 1).clamp(0.0, 1.5) * 72,
        child: ListView(scrollDirection: Axis.horizontal, children: children),
      ),
      const SizedBox(height: 22),
    ],
  );
}

/// "Haftanın fırsatları" — web'deki şeritle aynı: tüm ilanlar arasından adil değerinin en çok altındaki 12 ilan,
/// "Tümünü gör" ile hepsi (/api/cars?firsat=1, en çok piyasa altında olan önce).
class DealsStrip extends StatefulWidget {
  final Object? refreshSignal;
  const DealsStrip({super.key, this.refreshSignal});

  @override
  State<DealsStrip> createState() => _DealsStripState();
}

class _DealsStripState extends State<DealsStrip> {
  late Future<DealsResult> _future;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant DealsStrip oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.refreshSignal != oldWidget.refreshSignal) {
      _load();
    }
  }

  void _load() {
    _future = ApiService().fetchDeals();
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<DealsResult>(
      future: _future,
      builder: (context, snapshot) {
        final result = snapshot.data;
        if (result == null || result.items.isEmpty) return const SizedBox.shrink();
        final total = NumberFormat.decimalPattern('tr_TR').format(result.total);
        return _stripShell(
          context,
          eyebrow: 'Piyasanın altında · $total ilan',
          title: 'Haftanın fırsatları',
          // Sayı zaten üst satırda yazıyor; düğme kısa tutulur ki üst satır düğmeye çarpıp iki satıra bölünmesin.
          action: result.total > result.items.length
              ? TextButton(
                  onPressed: () => Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => const SearchResultsScreen(params: {'firsat': '1'}, title: 'Haftanın fırsatları'),
                    ),
                  ),
                  style: TextButton.styleFrom(
                    foregroundColor: AppTheme.accentTextFor(Theme.of(context).brightness),
                    padding: const EdgeInsets.symmetric(horizontal: 10),
                    visualDensity: VisualDensity.compact,
                  ),
                  child: Semantics(
                    label: 'Fırsatların tümünü gör ($total)',
                    excludeSemantics: true,
                    child: const Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [Text('Tümü'), SizedBox(width: 2), Icon(Icons.arrow_forward_rounded, size: 17)],
                    ),
                  ),
                )
              : null,
          children: [for (final deal in result.items) _miniCard(context, deal.car, badge: deal.label, cheap: true)],
        );
      },
    );
  }
}

/// "En çok görüntülenenler" — web'deki TrendingStrip'in mobil karşılığı.
class TrendingStrip extends StatefulWidget {
  final Object? refreshSignal;
  const TrendingStrip({super.key, this.refreshSignal});

  @override
  State<TrendingStrip> createState() => _TrendingStripState();
}

class _TrendingStripState extends State<TrendingStrip> {
  late Future<List<CarListing>> _future;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(covariant TrendingStrip oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.refreshSignal != oldWidget.refreshSignal) {
      _load();
    }
  }

  void _load() {
    _future = ApiService().fetchTrending();
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<List<CarListing>>(
      future: _future,
      builder: (context, snapshot) {
        final items = snapshot.data ?? [];
        if (items.isEmpty) return const SizedBox.shrink();
        return _stripShell(
          context,
          eyebrow: 'Ziyaretçilerin ilgisi',
          title: 'En çok bakılanlar',
          children: items
              .map((car) => _miniCard(
                    context,
                    car,
                    badge: car.viewCount > 0 ? '${NumberFormat.decimalPattern('tr_TR').format(car.viewCount)} görüntülenme' : null,
                  ))
              .toList(),
        );
      },
    );
  }
}

/// "Son baktıkların" — cihazda tutulan görüntülenme geçmişi.
class RecentlyViewedStrip extends StatefulWidget {
  const RecentlyViewedStrip({super.key});

  @override
  State<RecentlyViewedStrip> createState() => _RecentlyViewedStripState();
}

class _RecentlyViewedStripState extends State<RecentlyViewedStrip> {
  List<CarListing> _items = [];

  // Art arda gelen yenilemelerde eski sonuç yenisinin üstüne yazmasın diye.
  int _generation = 0;

  @override
  void initState() {
    super.initState();
    _reload();
    // Giriş/çıkış (hesap değişimi) ve yeni görüntüleme olunca liste o hesaba göre yeniden okunur.
    ApiService().authRevision.addListener(_reload);
    RecentlyViewedStore.changes.addListener(_reload);
  }

  @override
  void dispose() {
    ApiService().authRevision.removeListener(_reload);
    RecentlyViewedStore.changes.removeListener(_reload);
    super.dispose();
  }

  /// Eski öğeler yenisi gelene kadar yerinde kalır; şerit boşalıp yeniden dolmaz.
  Future<void> _reload() async {
    final generation = ++_generation;
    try {
      final ids = await RecentlyViewedStore.list();
      final items = await ApiService().fetchCarsByIds(ids);
      if (mounted && generation == _generation) setState(() => _items = items);
    } catch (_) {
      // Ağ yoksa şerit eski haliyle kalır; ana sayfa açılışını bozmaz.
    }
  }

  /// Hesabın bakma geçmişini siler; şerit (changes bildirimiyle) hemen boşalır.
  Future<void> _clear() async {
    await RecentlyViewedStore.clear();
    if (mounted) setState(() => _items = []);
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    if (items.isEmpty) return const SizedBox.shrink();
    return _stripShell(
      context,
      eyebrow: 'Geçmiş',
      title: 'Son baktıkların',
      action: TextButton(
        onPressed: _clear,
        style: TextButton.styleFrom(foregroundColor: AppColors.of(context).muted, visualDensity: VisualDensity.compact),
        child: const Text('Geçmişi temizle'),
      ),
      children: items.map((car) => _miniCard(context, car)).toList(),
    );
  }
}

/// "Yakınımdaki ilanlar" girişi — web ana sayfasındaki satırın karşılığı. Konum yalnızca dokununca istenir
/// (ekran açılır açılmaz izin penceresi çıkmasın).
class NearbyPrompt extends StatelessWidget {
  const NearbyPrompt({super.key});

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 20),
      child: Material(
        color: c.surface2,
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const NearbyScreen())),
          child: Container(
            padding: const EdgeInsets.fromLTRB(12, 12, 12, 12),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: c.border),
            ),
            child: Row(
              children: [
                Container(
                  width: 38,
                  height: 38,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: c.fair.withValues(alpha: 0.12),
                    border: Border.all(color: c.fair.withValues(alpha: 0.3)),
                  ),
                  child: Icon(Icons.my_location, size: 19, color: c.fair),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Yakınımdaki ilanlar', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14.5)),
                      Text('Konumunu kullan, en yakın ilanları mesafeye göre sırala.',
                          style: TextStyle(color: c.muted, fontSize: 12.5)),
                    ],
                  ),
                ),
                Icon(Icons.chevron_right, color: c.faint),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
