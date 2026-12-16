import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:intl/intl.dart';
import 'package:latlong2/latlong.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/map_view.dart';

final _number = NumberFormat.decimalPattern('tr_TR');

bool _isDark(BuildContext context) => Theme.of(context).brightness == Brightness.dark;

List<Color> mapSteps(BuildContext context) => _isDark(context) ? mapStepsDark : mapStepsLight;

/// Haritanın üstündeki yazı zeminin renginden çevrelenir; altındaki sokak adıyla karışmaz.
List<Shadow> _halo(Color color) => [for (final blur in const [2.0, 3.0, 5.0]) Shadow(color: color, blurRadius: blur)];

/// Sokak haritası: gri tonlu, koyu temada ters çevrilmiş OpenStreetMap karoları. Yalnız yakın görünümde çizilir.
class MapTiles extends StatelessWidget {
  const MapTiles({super.key});

  static const _dark = ColorFilter.matrix(<double>[
    -0.17, -0.57, -0.06, 0, 225, //
    -0.17, -0.57, -0.06, 0, 228,
    -0.17, -0.57, -0.06, 0, 238,
    0, 0, 0, 1, 0,
  ]);

  static const _light = ColorFilter.matrix(<double>[
    0.42, 0.36, 0.04, 0, 46, //
    0.11, 0.67, 0.04, 0, 45,
    0.11, 0.36, 0.35, 0, 43,
    0, 0, 0, 1, 0,
  ]);

  @override
  Widget build(BuildContext context) {
    final filter = _isDark(context) ? _dark : _light;
    return TileLayer(
      urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      userAgentPackageName: 'com.otopiyasa.otopiyasa',
      tileBuilder: (context, tile, _) => ColorFiltered(colorFilter: filter, child: tile),
    );
  }
}

/// 81 il: uzakta ilan sayısına göre boyalı, yakında yalnız sınır çizgisi. [reveal] ikisi arasında yumuşak geçer.
class ProvinceLayer extends StatelessWidget {
  const ProvinceLayer({super.key, required this.provinces, required this.counts, required this.steps, required this.focus, required this.reveal});

  final List<Province> provinces;
  final Map<String, int> counts;
  final List<int> steps;
  final Province? focus;
  final Animation<double> reveal;

  @override
  Widget build(BuildContext context) {
    final dark = _isDark(context);
    final fills = mapSteps(context);
    final ground = Theme.of(context).scaffoldBackgroundColor;
    final gap = dark ? ground : Colors.white;
    final edge = dark ? const Color(0x47FFFFFF) : const Color(0x591C1A16);
    return AnimatedBuilder(
      animation: reveal,
      builder: (context, _) {
        final t = reveal.value;
        Polygon<Object> shape(Province p, List<LatLng> ring) {
          final focused = p == focus;
          final far = fills[stepOf(counts[p.name] ?? 0, steps)];
          final near = ground.withValues(alpha: focus == null || focused ? 0 : 0.62);
          return Polygon(
            points: ring,
            color: t == 0 ? far : Color.lerp(far, near, t),
            borderColor: Color.lerp(gap, focused ? AppTheme.accent : edge, t)!,
            borderStrokeWidth: focused ? 1 + 1.2 * t : 1,
          );
        }

        // Seçili ilin çizgisi komşularınkinin altında kalmasın diye en son çizilir.
        return PolygonLayer(
          simplificationTolerance: 0,
          polygons: [
            for (final p in provinces)
              if (p != focus) ...[for (final ring in p.rings) shape(p, ring)],
            if (focus != null) ...[for (final ring in focus!.rings) shape(focus!, ring)],
          ],
        );
      },
    );
  }
}

/// Yakınlık çeyrek basamaklarla izlenir: her karede yeniden hesaplanınca iki parmak hareketinde daireler titriyordu.
double _stepZoom(MapCamera camera) => (camera.zoom * 4).floorToDouble() / 4;

/// İl adı ve ilan sayısı. Türkiye'nin tamamı telefona sığdığında iller ada yetmez; biraz yakınlaşınca görünür.
class ProvinceNames extends StatefulWidget {
  const ProvinceNames({super.key, required this.provinces, required this.totals, required this.steps});

  final List<Province> provinces;
  final List<CityTotal> totals;
  final List<int> steps;

  @override
  State<ProvinceNames> createState() => _ProvinceNamesState();
}

class _ProvinceNamesState extends State<ProvinceNames> {
  static const _from = 5.25;
  double? _zoom;
  List<Marker> _markers = const [];

  @override
  void didUpdateWidget(ProvinceNames old) {
    super.didUpdateWidget(old);
    _zoom = null;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _zoom = null;
  }

  List<Marker> _place(MapCamera camera, double zoom) {
    if (zoom < _from) return const [];
    final byName = {for (final p in widget.provinces) p.name: p};
    final spots = [
      for (final t in widget.totals)
        if (byName[t.city] case final province?)
          (
            total: t,
            province: province,
            box: Rect.fromCenter(center: camera.projectAtZoom(province.label, zoom), width: t.city.length * 6.6 + 6, height: 28),
          ),
    ];
    final fills = mapSteps(context);
    final dark = _isDark(context);
    return [
      for (final i in pickLabels([for (final s in spots) s.box]))
        Marker(
          point: spots[i].province.label,
          width: spots[i].box.width + 20,
          height: 32,
          child: IgnorePointer(child: _name(spots[i].total, fills, dark)),
        ),
    ];
  }

  Widget _name(CityTotal total, List<Color> fills, bool dark) {
    final step = stepOf(total.count, widget.steps);
    final ink = step >= 4 ? (dark ? AppTheme.accentInk : Colors.white) : (dark ? AppTheme.text : AppTheme.textLight);
    final shadows = _halo(fills[step]);
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(total.city, softWrap: false, textScaler: TextScaler.noScaling, style: TextStyle(fontSize: 11, height: 1.2, fontWeight: FontWeight.w600, color: ink, shadows: shadows)),
          Text(_number.format(total.count), softWrap: false, textScaler: TextScaler.noScaling, style: AppText.num(size: 10.5, color: ink.withValues(alpha: 0.85)).copyWith(height: 1.2, shadows: shadows)),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final camera = MapCamera.of(context);
    final zoom = _stepZoom(camera);
    if (zoom != _zoom) {
      _zoom = zoom;
      _markers = _place(camera, zoom);
    }
    return MarkerLayer(markers: _markers);
  }
}

/// İlçeler: ilan sayısı yazan daireler. Üst üste binenler tek dairede toplanır, yaklaştıkça ayrılır.
class BubbleLayer extends StatefulWidget {
  const BubbleLayer({super.key, required this.clusters, required this.onTap});

  final List<MapCluster> clusters;
  final ValueChanged<Bubble<MapCluster>> onTap;

  @override
  State<BubbleLayer> createState() => _BubbleLayerState();
}

class _BubbleLayerState extends State<BubbleLayer> {
  double? _zoom;
  List<Marker> _markers = const [];

  @override
  void didUpdateWidget(BubbleLayer old) {
    super.didUpdateWidget(old);
    _zoom = null;
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _zoom = null;
  }

  static String _label(Bubble<MapCluster> b) => b.members.length > 1 ? '${b.lead.name} +${b.members.length - 1}' : b.lead.name;

  static double _labelWidth(Bubble<MapCluster> b) => _label(b).length * 6.8 + 10;

  List<Marker> _place(MapCamera camera, double zoom) {
    final bubbles = mergeBubbles(widget.clusters, count: (c) => c.count, at: (c) => camera.projectAtZoom(c.point, zoom));
    final named = bubbleNames(bubbles, _labelWidth);
    // Kalabalık daire üstte kalsın: en son çizilir.
    return [
      for (var i = bubbles.length - 1; i >= 0; i--)
        Marker(
          point: bubbles[i].lead.point,
          width: named.contains(i) ? _labelWidth(bubbles[i]).clamp(_touch(bubbles[i]), double.infinity) : _touch(bubbles[i]),
          height: _touch(bubbles[i]) + 2 * 18,
          child: _Bubble(bubble: bubbles[i], label: named.contains(i) ? _label(bubbles[i]) : null, touch: _touch(bubbles[i]), onTap: () => widget.onTap(bubbles[i])),
        ),
    ];
  }

  /// Küçük dairenin dokunma alanı da parmağa yeter.
  static double _touch(Bubble<MapCluster> b) => (b.radius * 2).clamp(40, double.infinity);

  @override
  Widget build(BuildContext context) {
    final camera = MapCamera.of(context);
    final zoom = _stepZoom(camera);
    if (zoom != _zoom) {
      _zoom = zoom;
      _markers = _place(camera, zoom);
    }
    return MarkerLayer(markers: _markers);
  }
}

class _Bubble extends StatelessWidget {
  const _Bubble({required this.bubble, required this.label, required this.touch, required this.onTap});

  final Bubble<MapCluster> bubble;
  final String? label;
  final double touch;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final scheme = Theme.of(context).colorScheme;
    final lead = bubble.lead;
    final plain = bubble.members.length == 1 && lead.district.isEmpty;
    final name = bubble.members.length == 1 ? '${lead.name}, ${_number.format(bubble.count)} ilan' : '${lead.name} ve ${bubble.members.length - 1} bölge daha, ${_number.format(bubble.count)} ilan, yaklaş';
    return Stack(
      clipBehavior: Clip.none,
      alignment: Alignment.center,
      children: [
        Semantics(
          button: true,
          label: name,
          excludeSemantics: true,
          onTap: onTap,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: onTap,
            child: SizedBox.square(
              dimension: touch,
              child: Center(
                child: Container(
                  width: bubble.radius * 2,
                  height: bubble.radius * 2,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: plain ? c.surface2 : AppTheme.accent,
                    border: Border.all(color: plain ? c.borderStrong : scheme.surface, width: 2),
                    boxShadow: const [BoxShadow(color: Color(0x66000000), blurRadius: 10, offset: Offset(0, 4))],
                  ),
                  child: Text(
                    _number.format(bubble.count),
                    textScaler: TextScaler.noScaling,
                    style: AppText.num(size: 12, weight: FontWeight.w600, color: plain ? scheme.onSurface : AppTheme.accentInk),
                  ),
                ),
              ),
            ),
          ),
        ),
        if (label != null)
          Positioned(
            top: 18 + touch / 2 + bubble.radius + 1,
            child: IgnorePointer(
              child: Text(
                label!,
                softWrap: false,
                textScaler: TextScaler.noScaling,
                style: TextStyle(fontSize: 11.5, height: 1.25, fontWeight: FontWeight.w600, color: scheme.onSurface, shadows: _halo(scheme.surface)),
              ),
            ),
          ),
      ],
    );
  }
}

class MapMe extends StatelessWidget {
  const MapMe({super.key});

  @override
  Widget build(BuildContext context) => Center(
        child: Container(
          width: 18,
          height: 18,
          decoration: BoxDecoration(
            color: const Color(0xFF3B82F6),
            shape: BoxShape.circle,
            border: Border.all(color: Colors.white, width: 3),
            boxShadow: const [BoxShadow(color: Color(0x403B82F6), spreadRadius: 6)],
          ),
        ),
      );
}

/// Renk basamaklarının anlamı.
class MapLegend extends StatelessWidget {
  const MapLegend({super.key, required this.steps});

  final List<int> steps;

  @override
  Widget build(BuildContext context) {
    if (steps.isEmpty) return const SizedBox.shrink();
    final c = AppColors.of(context);
    final fills = mapSteps(context);
    final limits = [1, ...steps];
    return IgnorePointer(
      child: Semantics(
        label: 'Renk ildeki ilan sayısını gösterir: açık renk az, koyu renk çok',
        excludeSemantics: true,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('İldeki ilan sayısı', textScaler: TextScaler.noScaling, style: TextStyle(fontSize: 11, color: c.muted)),
            const SizedBox(height: 5),
            Row(
              spacing: 2,
              children: [
                for (var i = 0; i < limits.length; i++)
                  SizedBox(
                    width: 42,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Container(
                          height: 7,
                          decoration: BoxDecoration(
                            color: fills[i + 1],
                            borderRadius: BorderRadius.horizontal(left: Radius.circular(i == 0 ? 4 : 0), right: Radius.circular(i == limits.length - 1 ? 4 : 0)),
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text('${_number.format(limits[i])}${i == limits.length - 1 ? '+' : ''}', textScaler: TextScaler.noScaling, style: AppText.num(size: 10.5, color: c.muted)),
                      ],
                    ),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

BoxDecoration _glass(BuildContext context) {
  final dark = _isDark(context);
  return BoxDecoration(
    color: dark ? const Color(0xF2181B20) : const Color(0xF7FFFFFF),
    borderRadius: BorderRadius.circular(14),
    border: Border.all(color: AppColors.of(context).border),
    boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: dark ? 0.4 : 0.1), blurRadius: 14, offset: const Offset(0, 4))],
  );
}

/// Haritanın üstünde yüzen düğme: yalnız simge ya da simge ve yazı.
class MapGlass extends StatelessWidget {
  const MapGlass({super.key, required this.onTap, required this.icon, this.label, this.tooltip, this.count = 0, this.busy = false});

  final VoidCallback onTap;
  final IconData icon;
  final String? label;
  final String? tooltip;

  /// Açık süzgeç sayısı gibi küçük sayı; 0 ise yazılmaz.
  final int count;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final ink = Theme.of(context).colorScheme.onSurface;
    final button = DecoratedBox(
      decoration: _glass(context),
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            child: Padding(
              padding: EdgeInsets.symmetric(horizontal: label == null ? 10 : 14),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                mainAxisAlignment: MainAxisAlignment.center,
                spacing: 8,
                children: [
                  if (busy) const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2)) else Icon(icon, size: 20, color: ink),
                  if (label != null) Text(label!, textScaler: MediaQuery.textScalerOf(context).clamp(maxScaleFactor: 1.2), style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600, color: ink)),
                  if (count > 0)
                    Container(
                      constraints: const BoxConstraints(minWidth: 18),
                      height: 18,
                      padding: const EdgeInsets.symmetric(horizontal: 5),
                      alignment: Alignment.center,
                      decoration: BoxDecoration(color: AppTheme.accent, borderRadius: BorderRadius.circular(9)),
                      child: Text('$count', textScaler: TextScaler.noScaling, style: AppText.num(size: 11, weight: FontWeight.w600, color: AppTheme.accentInk).copyWith(height: 1)),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    return tooltip == null ? button : Tooltip(message: tooltip, child: button);
  }
}

/// Alt alta tek kutuda duran düğmeler (yakınlaştır, uzaklaştır).
class MapGlassColumn extends StatelessWidget {
  const MapGlassColumn({super.key, required this.children});

  final List<({IconData icon, String tooltip, VoidCallback onTap})> children;

  @override
  Widget build(BuildContext context) => DecoratedBox(
        decoration: _glass(context),
        child: Material(
          color: Colors.transparent,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              for (var i = 0; i < children.length; i++) ...[
                if (i > 0) SizedBox(width: 24, child: Divider(color: AppColors.of(context).border)),
                IconButton(
                  tooltip: children[i].tooltip,
                  constraints: const BoxConstraints.tightFor(width: 44, height: 44),
                  icon: Icon(children[i].icon, size: 22, color: Theme.of(context).colorScheme.onSurface),
                  onPressed: children[i].onTap,
                ),
              ],
            ],
          ),
        ),
      );
}
