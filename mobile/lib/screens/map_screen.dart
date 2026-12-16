import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/services/device_location.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/map_view.dart';
import 'package:otopiyasa/widgets/map/map_cars_sheet.dart';
import 'package:otopiyasa/widgets/map/map_filters.dart';
import 'package:otopiyasa/widgets/map/map_layers.dart';
import 'package:otopiyasa/widgets/map/map_region_list.dart';
import 'package:url_launcher/url_launcher.dart';

/// İLAN HARİTASI (web'deki `/map` sayfasının karşılığı).
///
/// Açılışta Türkiye'nin 81 ili ilan sayısına göre boyalıdır ve altta illerin listesi durur; sokak haritası indirilmez. Bir ile
/// dokununca harita ona yaklaşır, sokak haritası ve ilçeler gelir, liste de o ilin ilçelerine döner.
class MapScreen extends StatefulWidget {
  const MapScreen({super.key});

  @override
  State<MapScreen> createState() => _MapScreenState();
}

class _MapScreenState extends State<MapScreen> with TickerProviderStateMixin {
  final _api = ApiService();
  final _map = MapController();
  final _sheet = DraggableScrollableController();

  /// Alttaki listenin ekrana oranı; üstünde duran düğmeler onunla birlikte iner çıkar.
  final _sheetSize = ValueNotifier<double>(0);
  ScrollController? _list;

  late final _flight = AnimationController(vsync: this, duration: const Duration(milliseconds: 620));
  late final _reveal = AnimationController(vsync: this, duration: const Duration(milliseconds: 280));
  VoidCallback? _onFlight;

  static List<Province>? _cachedProvinces;
  List<Province> _provinces = _cachedProvinces ?? const [];
  List<MapCluster> _clusters = const [];
  MapFilterOptions _options = (brands: const [], cities: const [], fuels: const [], models: const {});
  MapFilters _filters = const MapFilters();
  bool _loading = true;
  String? _error;
  int _request = 0;

  Province? _focus;

  /// Seçili ilin sığdığı yakınlık; bundan epey uzaklaşılırsa seçim kalkar.
  double _focusZoom = 0;

  /// Sokak haritası ve ilçeler görünüyor mu (yakın görünüm).
  bool _detail = false;

  LatLng? _me;
  bool _locating = false;

  /// Ekranın son ölçüsü: harita, listenin ve üst düğmelerin kapatmadığı alana sığdırılır.
  Size _box = Size.zero;
  EdgeInsets _safe = EdgeInsets.zero;

  /// İl seçmeden bu yakınlığa gelince ilçeler açılır.
  static const double _detailZoom = 8;
  static const double _maxZoom = 16;
  static const double _citySheet = 0.42;
  static const double _minSheet = 0.17;
  static const double _maxSheet = 0.92;
  static final _turkey = LatLngBounds(const LatLng(35.81, 25.66), const LatLng(42.11, 44.82));

  @override
  void initState() {
    super.initState();
    if (_provinces.isEmpty) {
      rootBundle.loadString('assets/tr_provinces.json').then((json) {
        _cachedProvinces = parseProvinces(json);
        if (mounted) setState(() => _provinces = _cachedProvinces!);
      });
    }
    _load();
    _api.fetchBrandModels().then((data) {
      if (!mounted) return;
      final raw = (data['brandFamilies'] ?? data['brandModels']) as Map<String, dynamic>? ?? const {};
      setState(() => _options = (
            brands: _options.brands,
            cities: _options.cities,
            fuels: _options.fuels,
            models: {for (final e in raw.entries) e.key: [for (final m in e.value as List<dynamic>) m.toString()]},
          ));
    }).catchError((_) {});
  }

  @override
  void dispose() {
    _flight.dispose();
    _reveal.dispose();
    _sheet.dispose();
    _sheetSize.dispose();
    _map.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final request = ++_request;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final f = _filters;
      final data = await _api.fetchMap(
        brand: f.brand,
        model: f.model,
        city: f.city,
        fuel: f.fuel,
        minPrice: f.minPrice,
        maxPrice: f.maxPrice,
        discountOnly: f.discountOnly,
        excludeOutliers: f.excludeOutliers,
      );
      if (!mounted || request != _request) return;
      final options = data['options'] as Map<String, dynamic>? ?? const {};
      List<String> list(String key) => [for (final v in options[key] as List<dynamic>? ?? const []) v.toString()];
      setState(() {
        _clusters = [for (final c in (data['clusters'] as List<dynamic>? ?? const []).whereType<Map<String, dynamic>>()) MapCluster.fromJson(c)];
        _options = (brands: list('brands'), cities: list('cities'), fuels: list('fuels'), models: _options.models);
        _loading = false;
      });
    } catch (e) {
      if (!mounted || request != _request) return;
      final message = e.toString().replaceFirst('Exception: ', '');
      setState(() {
        _error = message;
        _loading = false;
      });
      if (_clusters.isNotEmpty) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
    }
  }

  void _applyFilters(MapFilters next) {
    final city = next.city;
    final cityChanged = city != _filters.city;
    setState(() => _filters = next);
    _load();
    if (!cityChanged) return;
    final province = _provinces.where((p) => p.name == city).firstOrNull;
    if (province != null) {
      _focusOn(province);
    } else if (_focus != null) {
      _home();
    }
  }

  // --- Kamera -------------------------------------------------------------------------------------------------------------

  /// Türkiye görünümünde listenin payı: harita üstte tam sığacak kadar yer bırakılır, gerisi listenindir.
  double get _countrySheet {
    if (_box.isEmpty) return 0.6;
    final map = (_box.width - 28) / 2.34;
    return (1 - (_safe.top + 62 + map + 74) / _box.height).clamp(0.42, 0.68);
  }

  /// Yakında sağdaki düğmelere de pay bırakılır; ilin ucu altlarında kalıyordu.
  EdgeInsets _room(double sheet, {double bottom = 24, double right = 66}) => EdgeInsets.fromLTRB(14, _safe.top + 62, right, _box.height * sheet + bottom);

  CameraFit get _countryFit => CameraFit.bounds(bounds: _turkey, padding: _room(_countrySheet, bottom: 70, right: 14));

  /// Listenin ve üst düğmelerin arasında kalan haritanın ortası.
  Offset get _middle {
    final top = _safe.top + 62;
    return Offset(_box.width / 2, (top + _box.height * (1 - _sheetSize.value)) / 2);
  }

  void _flyTo(LatLng center, double zoom, {VoidCallback? then}) {
    final from = _map.camera;
    if (_onFlight != null) _flight.removeListener(_onFlight!);
    final scale = from.getZoomScale(zoom, from.zoom);
    final a = from.projectAtZoom(from.center);
    final b = from.projectAtZoom(center);
    void tick() {
      final t = Curves.easeInOutCubic.transform(_flight.value);
      final z = from.zoom + (zoom - from.zoom) * t;
      // Yakınlaşırken gidilen yer ekranda sabit bir noktaya doğru büyür; düz ara değerde harita yana savruluyordu.
      final k = (scale - 1).abs() < 0.02 ? t : (1 - 1 / from.getZoomScale(z, from.zoom)) / (1 - 1 / scale);
      _map.move(from.unprojectAtZoom(a + (b - a) * k, from.zoom), z);
    }

    _onFlight = tick;
    if (MediaQuery.disableAnimationsOf(context)) {
      _onFlight = null;
      _map.move(center, zoom);
      then?.call();
      return;
    }
    _flight
      ..addListener(tick)
      ..forward(from: 0).whenCompleteOrCancel(() {
        if (!mounted || _onFlight != tick) return;
        _flight.removeListener(tick);
        _onFlight = null;
        if (_flight.isCompleted) then?.call();
      });
  }

  bool get _flying => _onFlight != null;

  void _stopFlight() {
    if (_onFlight == null) return;
    _flight.removeListener(_onFlight!);
    _onFlight = null;
    _flight.stop();
  }

  void _setDetail(bool value) {
    if (_detail == value) return;
    setState(() => _detail = value);
    value ? _reveal.forward(from: 0) : _reveal.value = 0;
  }

  void _moveSheet(double size) {
    if (_list?.hasClients ?? false) _list!.jumpTo(0);
    if (_sheet.isAttached) _sheet.animateTo(size, duration: const Duration(milliseconds: 420), curve: Curves.easeOutCubic);
  }

  void _focusOn(Province province, {CameraFit? fit}) {
    HapticFeedback.selectionClick();
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() => _focus = province);
    _moveSheet(_citySheet);
    final bounds = LatLngBounds(LatLng(province.south, province.west), LatLng(province.north, province.east));
    final room = _room(_citySheet, bottom: 30);
    _focusZoom = CameraFit.bounds(bounds: bounds, padding: room).fit(_map.camera).zoom;
    final to = (fit ?? CameraFit.bounds(bounds: bounds, padding: room)).fit(_map.camera);
    // Yolda sokak haritası istenmez: ara yakınlıkların karoları boşuna inerdi.
    _flyTo(to.center, to.zoom, then: () => _setDetail(true));
  }

  void _home() {
    setState(() => _focus = null);
    _setDetail(false);
    _moveSheet(_countrySheet);
    _recentre();
  }

  void _recentre() {
    final to = _countryFit.fit(_map.camera);
    _flyTo(to.center, to.zoom);
  }

  /// Parmak kalkınca ya da düğmeyle yakınlaşınca: il epey uzaklaştıysa seçim kalkar; Türkiye iyice küçüldüyse ya da ekrandan
  /// çıktıysa harita yerine döner.
  void _settle() {
    final zoom = _map.camera.zoom;
    final lost = !_turkey.contains(_map.camera.screenOffsetToLatLng(_middle));
    if (_focus != null) {
      lost || zoom < _focusZoom - 0.9 ? _home() : _setDetail(true);
      return;
    }
    _setDetail(zoom >= _detailZoom && !lost);
    if (lost || zoom < _countryFit.fit(_map.camera).zoom + 0.2) _recentre();
  }

  void _onMapEvent(MapEvent event) {
    if (event.source == MapEventSource.mapController || event is MapEventNonRotatedSizeChange) return;
    // Uçuşu yalnız parmağın haritayı gerçekten oynatması keser; ile dokunuşun kendisi de bir olaydır.
    if (_flying && (event is MapEventWithMove || event is MapEventDoubleTapZoomStart)) _stopFlight();
    if (event is MapEventWithMove && _focus == null) _setDetail(event.camera.zoom >= _detailZoom);
    if (event is MapEventMoveEnd || event is MapEventDoubleTapZoomEnd) _settle();
  }

  void _zoomBy(double delta) {
    HapticFeedback.selectionClick();
    final zoom = (_map.camera.zoom + delta).clamp(4.0, _maxZoom).toDouble();
    _flyTo(_map.camera.focusedZoomCenter(_middle, zoom), zoom, then: _settle);
  }

  Future<void> _locateMe() async {
    if (_locating) return;
    HapticFeedback.selectionClick();
    setState(() => _locating = true);
    try {
      final position = await currentDevicePosition();
      if (!mounted) return;
      final me = LatLng(position.latitude, position.longitude);
      final province = _provinces.where((p) => p.contains(me)).firstOrNull;
      if (province == null) throw Exception('Konumun Türkiye dışında görünüyor.');
      setState(() => _me = me);
      _focusOn(
        province,
        fit: CameraFit.bounds(
          bounds: LatLngBounds(LatLng(me.latitude - 0.12, me.longitude - 0.15), LatLng(me.latitude + 0.12, me.longitude + 0.15)),
          padding: _room(_citySheet),
        ),
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(e.toString().replaceFirst('Exception: ', '')),
            persist: false, // düğmeli bildirim varsayılan olarak kapanmıyor
            action: e is LocationSettingsNeeded ? SnackBarAction(label: 'Ayarları aç', onPressed: () => e.openSettings()) : null,
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _locating = false);
    }
  }

  // --- Dokunmalar -----------------------------------------------------------------------------------------------------------

  void _onTap(LatLng point) {
    final province = _provinces.where((p) => p.contains(point)).firstOrNull;
    if (province != null && province != _focus) _focusOn(province);
  }

  void _openBubble(Bubble<MapCluster> bubble) {
    HapticFeedback.selectionClick();
    if (bubble.members.length == 1 || _map.camera.zoom >= _maxZoom - 1) {
      _openDistrict(bubble.lead);
      return;
    }
    final camera = _map.camera;
    final to = CameraFit.coordinates(
      coordinates: [for (final m in bubble.members) m.point],
      padding: _room(_sheetSize.value, bottom: 44) + const EdgeInsets.symmetric(horizontal: 30),
      maxZoom: _maxZoom - 1,
    ).fit(camera);
    final zoom = math.max(to.zoom, math.min(camera.zoom + 1, _maxZoom - 1));
    final center = to.zoom >= zoom ? to.center : camera.focusedZoomCenter(camera.latLngToScreenOffset(bubble.lead.point), zoom);
    _flyTo(center, zoom, then: _settle);
  }

  void _openDistrict(MapCluster c) => showMapCars(
        context,
        title: c.district.isEmpty ? '${c.city}, ilçesi belirtilmemiş' : '${c.district}, ${c.city}',
        clusterKey: c.key,
        count: c.count,
        minPrice: c.minPrice,
        filters: _filters.params,
      );

  void _openCity(CityTotal t) => showMapCars(context, title: t.city, clusterKey: '${t.city}|', count: t.count, minPrice: t.minPrice, filters: _filters.params, wholeCity: true);

  Future<void> _openFilters() async {
    final next = await showMapFilters(context, _filters, _options);
    if (next != null && mounted) _applyFilters(next);
  }

  // --- Çizim ----------------------------------------------------------------------------------------------------------------

  @override
  Widget build(BuildContext context) {
    final totals = cityTotals(_clusters);
    final steps = countSteps(totals.map((t) => t.count));
    final counts = {for (final t in totals) t.city: t.count};
    final focused = _focus;
    final shown = focused == null ? _clusters : [for (final c in _clusters) if (c.city == focused.name) c];
    final close = _detail || focused != null;

    return PopScope(
      canPop: !close,
      onPopInvokedWithResult: (popped, _) {
        if (!popped) _home();
      },
      child: Scaffold(
        resizeToAvoidBottomInset: false,
        body: LayoutBuilder(
          builder: (context, constraints) {
            final box = constraints.biggest;
            final first = _box.isEmpty;
            final turned = !first && box != _box;
            _box = box;
            _safe = MediaQuery.paddingOf(context);
            if (first) _sheetSize.value = _countrySheet;
            if (turned) {
              WidgetsBinding.instance.addPostFrameCallback((_) {
                if (mounted && !close) _recentre();
              });
            }
            return Stack(
              children: [
                Positioned.fill(
                  child: FlutterMap(
                    mapController: _map,
                    options: MapOptions(
                      initialCameraFit: _countryFit,
                      minZoom: 4,
                      maxZoom: _maxZoom,
                      backgroundColor: Theme.of(context).scaffoldBackgroundColor,
                      // İki parmakla döndürme kapalı (yakınlaştırırken harita istemeden dönüyordu). Çift dokunma yalnız yakında: uzakta
                      // ile dokunuşun ikinci dokunuşu beklemesine gerek yok.
                      interactionOptions: InteractionOptions(
                        flags: InteractiveFlag.drag | InteractiveFlag.pinchMove | InteractiveFlag.pinchZoom | (_detail ? InteractiveFlag.doubleTapZoom | InteractiveFlag.flingAnimation : 0),
                      ),
                      onTap: (_, point) => _onTap(point),
                      onMapEvent: _onMapEvent,
                    ),
                    children: [
                      if (_detail) const MapTiles(),
                      ProvinceLayer(provinces: _provinces, counts: counts, steps: steps, focus: focused, reveal: _reveal),
                      if (!_detail) ProvinceNames(provinces: _provinces, totals: totals, steps: steps),
                      if (_detail) FadeTransition(opacity: _reveal, child: BubbleLayer(clusters: shown, onTap: _openBubble)),
                      if (_me != null) MarkerLayer(markers: [Marker(point: _me!, width: 30, height: 30, child: const MapMe())]),
                    ],
                  ),
                ),
                _topBar(context, close),
                _overSheet(
                  base: close ? _citySheet : _countrySheet,
                  left: 14,
                  child: close ? const _Attribution() : MapLegend(steps: steps),
                ),
                _overSheet(base: close ? _citySheet : _countrySheet, right: 14, child: _controls(close)),
                NotificationListener<DraggableScrollableNotification>(
                  onNotification: (n) {
                    _sheetSize.value = n.extent;
                    return false;
                  },
                  child: DraggableScrollableSheet(
                    controller: _sheet,
                    initialChildSize: _countrySheet,
                    minChildSize: _minSheet,
                    maxChildSize: _maxSheet,
                    snap: true,
                    snapSizes: [_citySheet, if (_countrySheet > _citySheet) _countrySheet],
                    builder: (context, controller) {
                      _list = controller;
                      return _SheetSurface(
                        child: MapRegionList(
                          controller: controller,
                          clusters: _clusters,
                          city: focused?.name,
                          loading: _loading,
                          error: _error,
                          filters: _filters,
                          onFilters: _applyFilters,
                          onRetry: _load,
                          onCity: (city) {
                            final province = _provinces.where((p) => p.name == city).firstOrNull;
                            if (province != null) _focusOn(province);
                          },
                          onDistrict: _openDistrict,
                          onWholeCity: _openCity,
                          onSearch: () => _sheet.animateTo(_maxSheet, duration: const Duration(milliseconds: 320), curve: Curves.easeOutCubic),
                        ),
                      );
                    },
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _topBar(BuildContext context, bool close) {
    final active = _filters.active.length;
    return Positioned(
      top: _safe.top + 8,
      left: 14,
      right: 14,
      child: Row(
        children: [
          if (close)
            MapGlass(onTap: _home, label: 'Bütün Türkiye', icon: Icons.arrow_back_rounded)
          else
            MapGlass(onTap: () => Navigator.maybePop(context), icon: Icons.arrow_back_rounded, tooltip: 'Geri'),
          const Spacer(),
          MapGlass(
            onTap: _openFilters,
            icon: Icons.tune_rounded,
            label: close ? null : 'Süzgeç',
            tooltip: active == 0 ? 'Süzgeç' : 'Süzgeç, $active açık',
            count: active,
            busy: _loading && _clusters.isNotEmpty,
          ),
        ],
      ),
    );
  }

  Widget _controls(bool close) => Column(
        mainAxisSize: MainAxisSize.min,
        spacing: 10,
        children: [
          if (close)
            MapGlassColumn(
              children: [
                (icon: Icons.add_rounded, tooltip: 'Yakınlaştır', onTap: () => _zoomBy(1)),
                (icon: Icons.remove_rounded, tooltip: 'Uzaklaştır', onTap: () => _zoomBy(-1)),
              ],
            ),
          MapGlass(onTap: _locateMe, icon: Icons.my_location_rounded, tooltip: 'Konumum', busy: _locating),
        ],
      );

  /// Listenin hemen üstünde durur ve onunla kayar; liste haritayı kaplayınca silinir.
  Widget _overSheet({required double base, required Widget child, double? left, double? right}) => ValueListenableBuilder<double>(
        valueListenable: _sheetSize,
        child: child,
        builder: (context, size, child) {
          final hidden = size > base + 0.05;
          return Positioned(
            left: left,
            right: right,
            bottom: _box.height * size + 12,
            child: IgnorePointer(
              ignoring: hidden,
              child: ExcludeSemantics(
                excluding: hidden,
                child: AnimatedOpacity(opacity: hidden ? 0 : 1, duration: const Duration(milliseconds: 160), child: child),
              ),
            ),
          );
        },
      );
}

class _SheetSurface extends StatelessWidget {
  const _SheetSurface({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    const shape = BorderRadius.vertical(top: Radius.circular(26));
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: shape,
        boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: dark ? 0.55 : 0.14), blurRadius: 24, offset: const Offset(0, -4))],
      ),
      child: Material(
        color: Theme.of(context).colorScheme.surface,
        shape: RoundedRectangleBorder(borderRadius: shape, side: BorderSide(color: AppColors.of(context).border)),
        clipBehavior: Clip.antiAlias,
        child: child,
      ),
    );
  }
}

/// Karo kullanım koşulu: kaynak haritanın üstünde yazmalı.
class _Attribution extends StatelessWidget {
  const _Attribution();

  @override
  Widget build(BuildContext context) => Semantics(
        link: true,
        child: GestureDetector(
          onTap: () => launchUrl(Uri.parse('https://www.openstreetmap.org/copyright'), mode: LaunchMode.externalApplication),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
            decoration: BoxDecoration(color: Theme.of(context).colorScheme.surface.withValues(alpha: 0.8), borderRadius: BorderRadius.circular(6)),
            child: Text('© OpenStreetMap katkıcıları', textScaler: TextScaler.noScaling, style: TextStyle(fontSize: 10, color: AppColors.of(context).muted)),
          ),
        ),
      );
}
