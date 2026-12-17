import 'dart:async';
import 'dart:math' as math;

import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:otopiyasa/models/car.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/widgets/fuel_cost_card.dart';
import 'package:otopiyasa/widgets/listing_description.dart';
import 'package:otopiyasa/widgets/listing_map.dart';
import 'package:otopiyasa/widgets/listing_quality_badge.dart';
import 'package:otopiyasa/services/recently_viewed_store.dart';
import 'package:otopiyasa/widgets/listing_interaction.dart';
import 'package:otopiyasa/screens/compare_screen.dart';
import 'package:otopiyasa/screens/photo_viewer_screen.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/market_position.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/widgets/empty_state.dart';
import 'package:otopiyasa/widgets/market_badge.dart';
import 'package:otopiyasa/widgets/price_histogram.dart';
import 'package:otopiyasa/widgets/damage_diagram.dart';
import 'package:otopiyasa/widgets/buyer_checklist.dart';
import 'package:otopiyasa/widgets/favorite_sheets.dart';
import 'package:otopiyasa/widgets/report_dialog.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:otopiyasa/widgets/listing_image.dart';
import 'package:otopiyasa/utils/car_headline.dart';
import 'package:otopiyasa/utils/tr_text.dart';
import 'package:otopiyasa/widgets/car_card.dart' show SourcePill, PhotoBadge;
import 'package:otopiyasa/widgets/market_gauge.dart';
import 'package:otopiyasa/widgets/market_tempo_card.dart';
import 'package:otopiyasa/models/price_scale.dart';
import 'package:otopiyasa/widgets/price_scale_card.dart';

class DetailScreen extends StatefulWidget {
  const DetailScreen({super.key, required this.carId, this.initialCar});

  final String carId;
  final CarListing? initialCar;

  @override
  State<DetailScreen> createState() => _DetailScreenState();
}

class _DetailScreenState extends State<DetailScreen> {
  final _api = ApiService();
  CarListing? _car;
  bool _loading = true;
  bool _isFavorite = false;
  bool _togglingFavorite = false;
  List<FavoriteList> _favLists = const [];
  FavoriteMeta? _favMeta;
  String? _error;
  int _activeImageIndex = 0;
  Map<String, dynamic>? _fuelCost;
  PriceScale? _priceScale;
  bool _inCompare = false;
  /// Benzer ilanlar: web'deki gibi ilk 24 gösterilir, "Daha fazlasını gör" her basışta 24 ekler (ilan detayındaki ilk sayfa
  /// bitince sonrakiler sunucudan sayfa sayfa gelir). Satırlar listenin kendi elemanları olduğu için ekrana yaklaşmayanın
  /// küçük resmi inmez; eskiden tek sütunun içindeydi ve ilan açılınca hepsi indiği için 6 ile sınırlanmıştı.
  static const _similarStep = 24;
  int _similarShown = _similarStep;
  List<CarListing>? _similarItems;
  bool _similarLoading = false;
  bool _similarFailed = false;
  bool _similarExhausted = false;

  @override
  void initState() {
    super.initState();
    CompareStore.contains(widget.carId).then((value) {
      if (mounted) setState(() => _inCompare = value);
    });
    // Yayından kaldırılmış araç kontrolü: Eğer initialCar aktif değilse ve kullanıcı admin değilse gösterme
    if (widget.initialCar != null && !widget.initialCar!.isActive && !_api.isAdmin) {
      _car = null;
      _error = 'Bu ilan yayından kaldırılmış veya bulunamadı.';
      _loading = false;
    } else {
      _car = widget.initialCar;
      _loading = widget.initialCar == null;
    }
    _load();
    if (_api.isLoggedIn) _loadFavoriteState();
    // İlan bağlantısıyla soğuk açılışta oturum bu ekrandan sonra geri gelir: o an kalp (favori) durumu yüklenir.
    _api.authRevision.addListener(_onAuthChanged);
    // Görüntülenme + bekçi önceliği (kaynakta son kontrolü eski ilan sıranın başına alınır).
    _api.reportView(widget.carId);
    _api.fetchFuelCost(widget.carId).then((cost) {
      if (mounted && cost != null) setState(() => _fuelCost = cost);
    });
    _api.fetchPriceScale(widget.carId).then((scale) {
      if (mounted && scale != null) setState(() => _priceScale = scale);
    });
  }

  Future<void> _load() async {
    if (_car == null) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final car = await _api.fetchCar(widget.carId);
      // İlan kaldırılmış veya satılmışsa ve kullanıcı admin değilse gösterme
      if (!car.isActive && !_api.isAdmin) {
        if (mounted) {
          setState(() {
            _car = null;
            _error = 'Bu ilan yayından kaldırılmış veya bulunamadı.';
            _loading = false;
          });
        }
        return;
      }
      var isFavorite = false;
      if (_api.isLoggedIn) {
        final favoriteIds =
            (_api.currentUser?['favorites'] as List<dynamic>? ?? [])
                .map((id) => id.toString());
        isFavorite = favoriteIds.contains(widget.carId);
      }
      if (mounted) {
        setState(() {
          _car = car;
          _isFavorite = isFavorite;
          _loading = false;
        });
      }
      unawaited(RecentlyViewedStore.record(widget.carId));
    } catch (error) {
      if (mounted) {
        setState(() {
          _car = null;
          _error = 'Bu ilan yayından kaldırılmış veya bulunamadı.';
          _loading = false;
        });
      }
    }
  }

  /// Favori kimliği, listeler ve bu ilanın not/bildirim ayarı.
  void _onAuthChanged() {
    if (mounted && _api.isLoggedIn) _loadFavoriteState();
  }

  @override
  void dispose() {
    _api.authRevision.removeListener(_onAuthChanged);
    super.dispose();
  }

  Future<void> _loadFavoriteState() async {
    try {
      final state = await _api.fetchFavoriteState();
      if (!mounted) return;
      setState(() {
        _isFavorite = state.ids.contains(widget.carId);
        _favLists = state.lists;
        _favMeta = state.meta[widget.carId];
      });
    } catch (_) {
      // Durum alınamazsa kalp, oturumdaki favori listesine göre görünmeye devam eder.
    }
  }

  void _snack(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  FavoriteList? get _currentFavList {
    for (final list in _favLists) {
      if (list.contains(widget.carId)) return list;
    }
    return null;
  }

  /// Favorilerin değiştiğini diğer ekranlara (Favoriler sekmesi) ve oturuma bildirir.
  Future<void> _favoritesChanged() async {
    ApiService.favoritesRevision.value++;
    final refreshed = await _api.me();
    if (refreshed != null) _api.currentUser = refreshed;
  }

  /// Kalbe dokununca: favori değilse "hangi listeye ekleyelim?", favoriyse seçenek menüsü
  /// (not, fiyat bildirimi, başka listeye taşı, favorilerden kaldır).
  Future<void> _onHeart() async {
    HapticFeedback.lightImpact();
    if (!_api.isLoggedIn) {
      _snack('Favorilere eklemek için giriş yapmalısın');
      return;
    }
    if (_togglingFavorite) return;
    setState(() => _togglingFavorite = true);
    try {
      if (_favLists.isEmpty) await _loadFavoriteState();
      if (!mounted) return;
      if (!_isFavorite) {
        await _addToList();
      } else {
        await _openFavoriteMenu();
      }
    } finally {
      if (mounted) setState(() => _togglingFavorite = false);
    }
  }

  Future<void> _addToList() async {
    final pick = await showFavoriteListPicker(context, title: 'Hangi listeye ekleyelim?', lists: _favLists);
    if (pick == null || !mounted) return;
    try {
      final lists = await applyFavoriteListPick(_api, widget.carId, pick);
      if (!mounted) return;
      setState(() {
        _favLists = lists;
        _isFavorite = true;
      });
      final name = _currentFavList?.name ?? 'Favori Listem';
      _snack('"$name" listesine eklendi');
      unawaited(_favoritesChanged());
    } catch (error) {
      _snack(error.toString().replaceFirst('Exception: ', ''));
    }
  }

  Future<void> _openFavoriteMenu() async {
    final car = _car;
    final action = await showFavoriteCarMenu(
      context,
      title: car?.title ?? 'İlan',
      listName: _currentFavList?.name ?? 'Favori Listem',
      meta: _favMeta,
    );
    if (action == null || !mounted) return;
    switch (action) {
      case FavoriteMenuAction.note:
        final saved = await showFavoriteNoteSheet(context, carId: widget.carId, meta: _favMeta);
        if (saved != null && mounted) setState(() => _favMeta = saved);
      case FavoriteMenuAction.alert:
        final saved = await showFavoriteAlertSheet(context, carId: widget.carId, meta: _favMeta, price: car?.price);
        if (saved != null && mounted) setState(() => _favMeta = saved);
      case FavoriteMenuAction.move:
        final pick = await showFavoriteListPicker(
          context,
          title: 'Hangi listeye taşıyalım?',
          lists: _favLists,
          currentId: _currentFavList?.id,
        );
        if (pick == null || !mounted) return;
        try {
          final lists = await applyFavoriteListPick(_api, widget.carId, pick);
          if (!mounted) return;
          setState(() => _favLists = lists);
          _snack('İlan "${_currentFavList?.name ?? 'Favori Listem'}" listesine taşındı');
          unawaited(_favoritesChanged());
        } catch (error) {
          _snack(error.toString().replaceFirst('Exception: ', ''));
        }
      case FavoriteMenuAction.remove:
        try {
          await _api.removeFavorite(widget.carId);
          if (!mounted) return;
          setState(() {
            _isFavorite = false;
            _favMeta = null;
            _favLists = [
              for (final list in _favLists)
                FavoriteList(id: list.id, name: list.name, carIds: list.carIds.where((e) => e != widget.carId).toList()),
            ];
          });
          _snack('Favorilerden kaldırıldı');
          unawaited(_favoritesChanged());
        } catch (error) {
          _snack(error.toString().replaceFirst('Exception: ', ''));
        }
    }
  }

  /// Karşılaştırma listesine ekler/çıkarır; hem fotoğrafın üstündeki düğme hem alttaki buton bunu kullanır.
  Future<void> _toggleCompare(CarListing car) async {
    HapticFeedback.selectionClick();
    // context'i async boşluktan ÖNCE yakala; sonrasında State'in kendi `mounted` kontrolü geçerli olan.
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);
    final wasThere = _inCompare;
    final added = await CompareStore.toggle(car.id);
    if (!mounted) return;
    setState(() => _inCompare = added);
    final full = !wasThere && !added;
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(
      SnackBar(
        content: Text(full
            ? 'Karşılaştırma listesi dolu (en fazla ${CompareStore.maxItems} araç)'
            : added
                ? 'Karşılaştırmaya eklendi'
                : 'Karşılaştırmadan çıkarıldı'),
        // Flutter 3.38'den beri düğmeli bildirim varsayılan olarak hiç kapanmıyor; listenin altını örtüyordu.
        persist: false,
        action: SnackBarAction(
          label: 'Aç',
          onPressed: () => navigator.push(MaterialPageRoute(builder: (_) => const CompareScreen())),
        ),
      ),
    );
  }

  Future<void> _openListing(String url) async {
    final uri = Uri.tryParse(url);
    if (uri == null) return;
    final opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!opened && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Bağlantı açılamadı')),
      );
    }
  }

  /// Sunucunun paylaşım özeti: fiyat, piyasa konumu, km, yakıt, vites, şehir ve hasar özeti + bağlantı (web ile aynı).
  void _share(CarListing car) {
    SharePlus.instance.share(
      ShareParams(text: car.shareText ?? '${car.title} — ${_formatPrice(car.price)}\nhttps://otopiyasa.app/cars/${car.id}'),
    );
  }

  /// Alt çubuk yalnızca yayındaki, kaynağı başka sitede olan ilanlarda: fiyat her an görünür, ana eylem tek dokunuşta.
  bool _hasActionBar(CarListing car) => car.isActive && car.listingUrl.isNotEmpty;

  Widget _buildActionBar(CarListing car) {
    final c = AppColors.of(context);
    final theme = Theme.of(context);
    final position = MarketPosition.of(car.price, car.fairPrice, car.fairSample);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: theme.cardTheme.color ?? theme.colorScheme.surface,
        border: Border(top: BorderSide(color: c.border)),
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 14, 10),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    FittedBox(
                      fit: BoxFit.scaleDown,
                      alignment: Alignment.centerLeft,
                      child: Text(
                        _formatPrice(car.price),
                        maxLines: 1,
                        softWrap: false,
                        style: AppText.num(size: 20, weight: FontWeight.w600, color: theme.colorScheme.onSurface),
                      ),
                    ),
                    if (position != null)
                      Text(
                        position.label,
                        style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: MarketGauge.bandColor(context, position.band)),
                      ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              FilledButton.icon(
                onPressed: () => _openListing(car.listingUrl),
                icon: const Icon(Icons.open_in_new, size: 18),
                label: const Text('İlana git'),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildImageGallery(CarListing car) {
    final allImages = car.images.isNotEmpty
        ? car.images
        : [car.imageUrl].where((u) => u.isNotEmpty).toList();

    if (allImages.isEmpty) {
      return AspectRatio(
        aspectRatio: 16 / 10,
        child: Stack(
          fit: StackFit.expand,
          children: [
            ListingImage(url: ''),
            Positioned(top: 10, right: 10, child: _compareOverlayButton(car)),
          ],
        ),
      );
    }

    return AspectRatio(
      aspectRatio: 16 / 10,
      child: Stack(
        fit: StackFit.expand,
        children: [
          PageView.builder(
            itemCount: allImages.length,
            // Komşu fotoğraf önceden indirilmez: galeride kimse hepsini görmüyor, hücresel veride her
            // fotoğraf 90–270 KB.
            onPageChanged: (idx) => setState(() => _activeImageIndex = idx),
            itemBuilder: (context, index) {
              final imgUrl = allImages[index];
              final isFirst = index == 0;
              // Tam genişlik galeri: 480 px çözüm yüksek yoğunluklu ekranlarda bulanık görünüyordu.
              final child = GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => openPhotoViewer(context, allImages, initialIndex: index),
                child: ListingImage(
                  url: imgUrl,
                  fit: BoxFit.cover,
                  cacheWidth: 1080,
                  // İlk fotoğrafın kart varyantı zaten önbellekte; diğerlerinde ~10 KB'lık önizleme.
                  tinyPreview: !isFirst,
                ),
              );
              return isFirst
                  ? Hero(tag: 'car-img-${car.id}', child: child)
                  : child;
            },
          ),
          if (allImages.length > 1)
            Positioned(
              right: 12,
              bottom: 12,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: Colors.black.withValues(alpha: 0.72),
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: Colors.white.withValues(alpha: 0.15)),
                ),
                child: Text(
                  '${_activeImageIndex + 1} / ${allImages.length}',
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 12,
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ),
            ),
          Positioned(top: 10, right: 10, child: _compareOverlayButton(car)),
        ],
      ),
    );
  }

  /// Fotoğrafın sağ üstündeki "karşılaştırmaya ekle" düğmesi; ekliyken dolu vurgulu görünür.
  Widget _compareOverlayButton(CarListing car) {
    final active = _inCompare;
    return Tooltip(
      message: active ? 'Karşılaştırmadan çıkar' : 'Karşılaştırmaya ekle',
      child: Material(
        color: active ? AppTheme.accent : Colors.black.withValues(alpha: 0.62),
        shape: const StadiumBorder(side: BorderSide(color: Color(0x33FFFFFF))),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: () => _toggleCompare(car),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                // Amber zeminde beyaz yazı okunmuyordu; ekliyken koyu mürekkep rengi.
                Icon(active ? Icons.check : Icons.compare_arrows, size: 17, color: active ? AppTheme.accentInk : Colors.white),
                const SizedBox(width: 5),
                Text(
                  active ? 'Karşılaştırmada' : 'Karşılaştır',
                  style: TextStyle(color: active ? AppTheme.accentInk : Colors.white, fontSize: 12, fontWeight: FontWeight.w700),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  String _formatPrice(int value) {
    return NumberFormat.currency(locale: 'tr_TR', symbol: '₺', decimalDigits: 0)
        .format(value);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('İlan Detayı'),
        actions: [
          IconButton(
            onPressed: _togglingFavorite ? null : _onHeart,
            icon: Icon(
              _isFavorite ? Icons.favorite : Icons.favorite_outline,
              color: _isFavorite ? AppColors.of(context).pricey : null,
            ),
            tooltip: _isFavorite ? 'Favori seçenekleri' : 'Favorilere ekle',
          ),
        ],
      ),
      body: _car != null
          ? Column(
              children: [
                if (_loading) const LinearProgressIndicator(minHeight: 2),
                Expanded(child: _buildContent(_car!)),
              ],
            )
          : _loading
              ? const Center(child: CircularProgressIndicator())
              : _buildUnavailableState(),
      bottomNavigationBar: _car != null && _hasActionBar(_car!) ? _buildActionBar(_car!) : null,
    );
  }

  Widget _buildUnavailableState() {
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 32, 16, 24),
      children: [
        EmptyState(
          icon: Icons.remove_shopping_cart_outlined,
          title: 'Bu ilan yayından kaldırılmış',
          message: _error ?? 'İncelemek istediğin ilan artık satışta değil ya da yayından kaldırılmış.',
          actionLabel: 'Geri dön',
          actionIcon: Icons.arrow_back,
          onAction: () => Navigator.of(context).maybePop(),
        ),
      ],
    );
  }

  Widget _buildContent(CarListing car) {
    return ListView(
      children: [
        // Rozet fotoğrafın dışında, sol üstte (siyah alanda).
        if (car.quality != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
            child: ListingQualityBadge(quality: car.quality!),
          ),
        _buildImageGallery(car),
        if (!car.isActive)
          Container(
            margin: const EdgeInsets.fromLTRB(16, 12, 16, 0),
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: AppColors.of(context).pricey.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: AppColors.of(context).pricey.withValues(alpha: 0.4)),
            ),
            child: Row(
              children: [
                Icon(Icons.lock_clock_outlined, color: AppColors.of(context).pricey, size: 24),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Piyasa arşivi (yönetici görünümü)',
                        style: TextStyle(fontWeight: FontWeight.bold, color: AppColors.of(context).pricey, fontSize: 13),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        'Bu araç orijinal sitede (${car.sourceSite.toUpperCase()}) yayından kalkmıştır.',
                        style: const TextStyle(fontSize: 12),
                      ),
                      if (car.removedAt != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 2),
                          child: Text(
                            'Arşive taşındı: ${relativeTimeTr(car.removedAt!)}'
                            '${car.removedReason.isNotEmpty ? ' — ${car.removedReason}' : ''}',
                            style: TextStyle(color: AppColors.of(context).muted, fontSize: 11),
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  SourcePill(source: car.sourceSite),
                  if (car.damageFlag) const PhotoBadge(text: 'Hasar kaydı', color: Color(0xFFC8281F)),
                  if (!car.isActive) PhotoBadge(text: car.statusLabel, color: Colors.black87),
                ],
              ),
              const SizedBox(height: 12),
              Text.rich(
                TextSpan(children: [
                  TextSpan(text: '${car.year}', style: TextStyle(color: Theme.of(context).colorScheme.onSurface)),
                  TextSpan(text: '  /  ', style: TextStyle(color: AppColors.of(context).faint)),
                  TextSpan(text: trUpper(car.city)),
                ]),
                style: AppText.eyebrow(context, size: 11),
              ),
              const SizedBox(height: 4),
              Builder(builder: (context) {
                final name = carHeadline(title: car.title, brand: car.brand, model: car.model);
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(name, style: AppText.display(size: 26, weight: FontWeight.w700)),
                    if (name != car.title) ...[
                      const SizedBox(height: 4),
                      Text(car.title, style: TextStyle(color: AppColors.of(context).muted, fontSize: 13.5, height: 1.35)),
                    ],
                  ],
                );
              }),
              const SizedBox(height: 10),
              // Grup içi boşluklar bölünmez; dar ekranda satır yalnız ayraçta kırılır ("0 / favori" olmaz).
              Text(
                [
                  '${NumberFormat.decimalPattern('tr_TR').format(car.mileage)}\u00A0km',
                  '${car.viewCount}\u00A0görüntülenme',
                  '${car.favoriteCount}\u00A0favori',
                ].join('\u00A0\u00A0·  '),
                style: AppText.num(size: 12, color: AppColors.of(context).muted),
              ),
              if (car.verifiedLabel.isNotEmpty) ...[
                const SizedBox(height: 6),
                Row(
                  children: [
                    Icon(Icons.check, size: 15, color: AppColors.of(context).cheap),
                    const SizedBox(width: 4),
                    Flexible(
                      child: Text(car.verifiedLabel, style: TextStyle(color: AppColors.of(context).cheap, fontSize: 12)),
                    ),
                  ],
                ),
              ],
              if (!car.isActive && car.status == 'sold') ...[
                const SizedBox(height: 12),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: AppColors.of(context).surface2,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: AppColors.of(context).border),
                  ),
                  child: const Text(
                    'Bu ilan satıldı olarak işaretlendi. Yeni teklif ya da soru gönderilemez.',
                    style: TextStyle(fontSize: 12.5),
                  ),
                ),
              ],
              const SizedBox(height: 16),
              Container(
                padding: const EdgeInsets.symmetric(vertical: 14),
                decoration: BoxDecoration(
                  border: Border.symmetric(horizontal: BorderSide(color: AppColors.of(context).border)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      _formatPrice(car.price),
                      style: AppText.num(size: 32, weight: FontWeight.w600, color: Theme.of(context).colorScheme.onSurface),
                    ),
                    const SizedBox(height: 12),
                    MarketGauge(price: car.price, avg: car.fairPrice, count: car.fairSample, large: true),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              MarketBadge(car: car),
              // Fiyat skalası kartı yalnızca yöneticiye: kullanıcı için bilgi katmaz (web ile aynı kural).
              if (_priceScale != null && _api.isAdmin) ...[
                const SizedBox(height: 12),
                PriceScaleCard(scale: _priceScale!),
              ],
              if (car.isActive && car.sourceSite != 'user') ...[
                const SizedBox(height: 12),
                MarketTempoCard(carId: car.id),
              ],
              const SizedBox(height: 16),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                // Bilinmeyen değer gösterilmez; kaynaktan henüz okunmamışlar tek etikette toplanır.
                children: [
                  for (final v in [car.fuelType, car.transmission, car.bodyType])
                    if (!_unknownFeature(v) && v != 'Doğrulanıyor') _chip(v),
                  if ([car.fuelType, car.transmission, car.bodyType].contains('Doğrulanıyor'))
                    _chip('Özellikler doğrulanıyor'),
                ],
              ),
              if (_fuelCost != null) ...[
                const SizedBox(height: 16),
                FuelCostCard(cost: _fuelCost!),
              ],
              if (car.priceHistory.length >= 2) ...[
                const SizedBox(height: 24),
                const Text(
                  'Fiyat geçmişi',
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
                ),
                const SizedBox(height: 12),
                _PriceHistoryChart(history: car.priceHistory),
              ],
              if (car.priceBins.isNotEmpty) ...[
                const SizedBox(height: 24),
                PriceHistogramChart(bins: car.priceBins, segmentLabel: car.segmentLabel),
              ],
              const SizedBox(height: 16),
              ListingDescription(value: car.description),
              if (car.description.trim().isNotEmpty) const SizedBox(height: 16),
              // Web ilan sayfasıyla aynı: açıklamadaki özet kazandıysa kaynağın (işaretlenmemiş) şeması gösterilmez.
              DamageDiagram(
                paintChange: car.effectivePaintChange,
                damageFlag: car.damageFlag,
                // Sunucunun parça listesi (kaynak şeması boşsa açıklamadan okunan parçalar); eski yanıtta kaynağın şeması.
                damageParts: car.viewDamageParts ?? (car.paintFromDescription ? const [] : car.damageParts),
                partsFromDescription: car.damagePartsFromDescription,
                paintFromDescription: car.paintFromDescription,
                sourceSite: car.sourceSite,
              ),
              if (car.checklist.isNotEmpty) ...[
                const SizedBox(height: 16),
                BuyerChecklist(items: car.checklist),
              ],
              if (car.mapPoint != null) ...[
                const SizedBox(height: 20),
                ListingMap(point: car.mapPoint!),
              ],
              const SizedBox(height: 20),
              // Yayındaki dış ilanda "İlana git" alttaki sabit çubukta; arşivdeki ilanda (yönetici) burada kalır.
              if (car.listingUrl.isNotEmpty && !_hasActionBar(car)) ...[
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: () => _openListing(car.listingUrl),
                    icon: const Icon(Icons.open_in_new, size: 19),
                    label: const Text('Orijinal ilana git'),
                  ),
                ),
                const SizedBox(height: 10),
              ],
              // İki düğme eşit genişlikte; dar ekranda (320 px) alt alta, tam genişlikte.
              LayoutBuilder(
                builder: (context, constraints) {
                  final compare = OutlinedButton.icon(
                    onPressed: () => _toggleCompare(car),
                    icon: Icon(_inCompare ? Icons.check : Icons.compare_arrows, size: 19),
                    label: Text(_inCompare ? 'Karşılaştırmada' : 'Karşılaştır'),
                  );
                  final share = OutlinedButton.icon(
                    onPressed: () => _share(car),
                    icon: const Icon(Icons.ios_share, size: 19),
                    label: const Text('Paylaş'),
                  );
                  if (constraints.maxWidth < 340) {
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [compare, const SizedBox(height: 10), share],
                    );
                  }
                  return Row(
                    children: [
                      Expanded(child: compare),
                      const SizedBox(width: 10),
                      Expanded(child: share),
                    ],
                  );
                },
              ),
              const SizedBox(height: 6),
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(
                  onPressed: () => showReportDialog(
                    context,
                    reasons: listingReportReasons,
                    onSubmit: (reason, note) => _api.reportListing(carId: car.id, reason: reason, note: note),
                  ),
                  icon: const Icon(Icons.flag_outlined, size: 16),
                  label: const Text('İlanı bildir', style: TextStyle(fontSize: 12.5)),
                  style: TextButton.styleFrom(foregroundColor: AppColors.of(context).muted),
                ),
              ),
              // Teklif + soru-cevap (yalnızca üye ilanlarında ve aktif ilanlarda görünür).
              ListingInteraction(
                carId: car.id,
                sourceSite: car.sourceSite,
                listingPrice: car.price,
                isActive: car.isActive,
              ),
            ],
          ),
        ),
        ..._buildSimilarSection(car),
      ],
    );
  }

  /// Benzer ilanlar bölümü: başlık, satırlar ve "Daha fazlasını gör" ListView'un ayrı elemanlarıdır (bkz. _similarStep).
  List<Widget> _buildSimilarSection(CarListing car) {
    final items = _similarItems ?? car.similarCars;
    if (items.isEmpty) return const [];
    final shown = _similarShown < items.length ? _similarShown : items.length;
    final total = _similarExhausted ? items.length : ((car.similarTotal ?? 0) > items.length ? car.similarTotal! : items.length);
    final remaining = total - shown;
    return [
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
        child: Row(
          children: [
            Icon(Icons.auto_awesome, size: 18, color: AppTheme.accentTextFor(Theme.of(context).brightness)),
            const SizedBox(width: 8),
            const Text(
              'Benzer ilanlar',
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
            ),
            const Spacer(),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
              decoration: BoxDecoration(
                color: AppTheme.accent.withValues(alpha: 0.15),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: AppTheme.accent.withValues(alpha: 0.3)),
              ),
              child: Text(
                '$total İlan',
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.bold,
                  color: AppTheme.accentTextFor(Theme.of(context).brightness),
                ),
              ),
            ),
          ],
        ),
      ),
      for (final similar in items.take(shown))
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
          child: _buildSimilarCarRow(context, similar),
        ),
      if (remaining > 0)
        Padding(
          padding: const EdgeInsets.only(bottom: 24),
          child: Center(
            child: _similarLoading
                ? const Padding(
                    padding: EdgeInsets.all(12),
                    child: SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2)),
                  )
                : TextButton.icon(
                    onPressed: () => _showMoreSimilar(car),
                    icon: Icon(_similarFailed ? Icons.refresh : Icons.expand_more),
                    label: Text(_similarFailed ? 'Yüklenemedi, tekrar dene' : 'Daha fazlasını gör ($remaining ilan daha)'),
                  ),
          ),
        )
      else
        const SizedBox(height: 16),
    ];
  }

  /// Önce elde olanlardan 24 daha açar; bitince sonraki sayfayı sunucudan ister (aynı ilan iki kez eklenmez).
  Future<void> _showMoreSimilar(CarListing car) async {
    final items = _similarItems ?? car.similarCars;
    if (_similarShown < items.length) {
      setState(() => _similarShown += _similarStep);
      return;
    }
    setState(() {
      _similarLoading = true;
      _similarFailed = false;
    });
    try {
      final page = await _api.fetchSimilarCars(car.id, offset: items.length, limit: _similarStep);
      final seen = items.map((c) => c.id).toSet();
      final fresh = page.where((c) => seen.add(c.id)).toList();
      if (!mounted) return;
      setState(() {
        _similarItems = [...items, ...fresh];
        _similarShown = items.length + fresh.length;
        _similarLoading = false;
        // Sunucu boş sayfa döndürdüyse (arada ilanlar yayından kalktıysa) düğme gizlenir.
        if (fresh.isEmpty) _similarExhausted = true;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _similarLoading = false;
        _similarFailed = true;
      });
    }
  }

  static const _unknownFeatureValues = {'', '-', 'bilinmiyor', 'belirtilmemiş', 'belirtilmemis', 'otomobil'};
  bool _unknownFeature(String v) => _unknownFeatureValues.contains(v.trim().toLowerCase());

  Widget _chip(String label) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: AppColors.of(context).surface2,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: AppColors.of(context).border),
      ),
      child: Text(label, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500)),
    );
  }

  /// Benzer ilan satırı. Renkler temadan gelir (eskiden sabit koyu kart + beyaz yazıydı, açık temada başlık okunmuyordu).
  Widget _buildSimilarCarRow(BuildContext context, CarListing similar) {
    final c = AppColors.of(context);
    final isDark = Theme.of(context).brightness == Brightness.dark;
    return InkWell(
      onTap: () => Navigator.of(context).push(
        MaterialPageRoute(
          builder: (_) => DetailScreen(carId: similar.id, initialCar: similar),
        ),
      ),
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: Theme.of(context).colorScheme.surface,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: c.border),
        ),
        child: Row(
          children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: SizedBox(
                width: 105,
                height: 78,
                child: similar.imageUrl.isEmpty
                    ? ColoredBox(
                        color: c.surface2,
                        child: Icon(Icons.directions_car, color: c.faint),
                      )
                    : ListingImage(
                        url: similar.imageUrl,
                        fit: BoxFit.cover,
                        cacheWidth: 320,
                      ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Başlık tam yazılır, alt satıra kayar: paket adı çoğunlukla sonda ("... SportTourer Icon"); eskiden iki
                  // satırda "..." ile kesildiği için dar ekranda görünmüyordu.
                  Text(
                    similar.title,
                    style: const TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.bold,
                      height: 1.25,
                    ),
                  ),
                  const SizedBox(height: 5),
                  Text(
                    '${similar.year} • ${NumberFormat.decimalPattern('tr_TR').format(similar.mileage)} km • ${similar.city}',
                    style: TextStyle(fontSize: 11, color: c.muted),
                  ),
                  const SizedBox(height: 5),
                  // Uzun fiyat ve kaynak adı dar ekrana sığmazsa kaynak alt satıra iner (taşma olmaz).
                  SizedBox(
                    width: double.infinity,
                    child: Wrap(
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 8,
                      children: [
                        Text(
                          _formatPrice(similar.price),
                          style: TextStyle(
                            fontSize: 14.5,
                            fontWeight: FontWeight.w900,
                            color: AppTheme.accentTextFor(isDark ? Brightness.dark : Brightness.light),
                          ),
                        ),
                        Text(
                          similar.sourceSite.toUpperCase(),
                          style: TextStyle(
                            fontSize: 9.5,
                            fontWeight: FontWeight.w700,
                            color: c.faint,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _PriceHistoryChart extends StatelessWidget {
  const _PriceHistoryChart({required this.history});

  final List<PricePoint> history;

  /// Ham adımı 1, 2, 2,5, 5 × 10^n biçiminde okunur bir adıma yuvarlar (yukarı).
  static double _niceStep(double raw) {
    if (raw <= 0) return 1;
    final magnitude = math.pow(10, (math.log(raw) / math.ln10).floor()).toDouble();
    for (final m in const [1.0, 2.0, 2.5, 5.0, 10.0]) {
      if (m * magnitude >= raw) return m * magnitude;
    }
    return 10 * magnitude;
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final sorted = [...history]..sort((a, b) => a.recordedAt.compareTo(b.recordedAt));
    final spots = [
      for (var i = 0; i < sorted.length; i++)
        FlSpot(i.toDouble(), sorted[i].price.toDouble()),
    ];
    final prices = sorted.map((p) => p.price).toList();
    final minPrice = prices.reduce((a, b) => a < b ? a : b).toDouble();
    final maxPrice = prices.reduce((a, b) => a > b ? a : b).toDouble();
    final padding = ((maxPrice - minPrice) * 0.15).clamp(1000.0, double.infinity);
    // Eksen adımı: kısa yazım üç anlamlı basamak gösterdiği için ("1,33 Mn") adım bu çözünürlükten küçük olursa aynı etiket
    // art arda yazılıyordu ("1,33 Mn", "1,33 Mn", "1,32 Mn"...). Adım hem okunur (1-2-2,5-5) hem de çözünürlükten büyük seçilir.
    final resolution = math.pow(10, (math.log(maxPrice.abs().clamp(1, double.infinity)) / math.ln10).floor() - 2).toDouble();
    final axisStep = math.max(_niceStep((maxPrice - minPrice + 2 * padding) / 4), resolution);
    final dateFormat = DateFormat('d MMM', 'tr_TR');
    final shortPrice = NumberFormat.compactCurrency(
      locale: 'tr_TR',
      symbol: '₺',
      decimalDigits: 0,
    );

    return Container(
      height: 220,
      // Sağda son tarih etiketinin yarısı kadar pay: "13 Ara" kart kenarına dayanıyordu.
      padding: const EdgeInsets.fromLTRB(8, 16, 26, 8),
      decoration: BoxDecoration(
        color: Theme.of(context).cardTheme.color ?? Theme.of(context).colorScheme.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: c.border),
      ),
      child: LineChart(
        LineChartData(
          minY: minPrice - padding,
          maxY: maxPrice + padding,
          gridData: FlGridData(
            drawVerticalLine: false,
            horizontalInterval: axisStep,
            getDrawingHorizontalLine: (_) => FlLine(
              color: c.border,
              strokeWidth: 1,
            ),
          ),
          borderData: FlBorderData(show: false),
          titlesData: FlTitlesData(
            topTitles: const AxisTitles(),
            rightTitles: const AxisTitles(),
            leftTitles: AxisTitles(
              sideTitles: SideTitles(
                showTitles: true,
                reservedSize: 56,
                interval: axisStep,
                // Uçlardaki (min/maks) ek etiketler adıma oturmadığı için komşusunun kopyası gibi görünüyordu.
                minIncluded: false,
                maxIncluded: false,
                getTitlesWidget: (value, _) => Text(
                  shortPrice.format(value),
                  style: TextStyle(fontSize: 10, color: c.muted),
                ),
              ),
            ),
            bottomTitles: AxisTitles(
              sideTitles: SideTitles(
                showTitles: true,
                interval: (sorted.length / 4).clamp(1, double.infinity).toDouble(),
                getTitlesWidget: (value, _) {
                  final index = value.toInt();
                  if (index < 0 || index >= sorted.length) return const SizedBox();
                  return Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text(
                      dateFormat.format(sorted[index].recordedAt),
                      style: TextStyle(fontSize: 10, color: c.muted),
                    ),
                  );
                },
              ),
            ),
          ),
          lineBarsData: [
            LineChartBarData(
              spots: spots,
              isCurved: true,
              curveSmoothness: 0.25,
              barWidth: 3,
              color: AppTheme.accent,
              dotData: FlDotData(show: sorted.length <= 12),
              belowBarData: BarAreaData(
                show: true,
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [
                    AppTheme.accent.withValues(alpha: 0.25),
                    AppTheme.accent.withValues(alpha: 0.0),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
