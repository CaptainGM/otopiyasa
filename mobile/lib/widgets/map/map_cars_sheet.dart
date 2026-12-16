import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:otopiyasa/screens/detail_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/widgets/empty_state.dart';
import 'package:otopiyasa/widgets/listing_image.dart';
import 'package:otopiyasa/widgets/sheet_insets.dart';

/// Haritada seçilen ilçenin ya da bütün ilin ilanları.
Future<void> showMapCars(
  BuildContext context, {
  required String title,
  required String clusterKey,
  required int count,
  required int minPrice,
  required Map<String, String> filters,
  bool wholeCity = false,
}) =>
    showModalBottomSheet<void>(
      context: context,
      useSafeArea: true,
      isScrollControlled: true,
      builder: (context) => DraggableScrollableSheet(
        initialChildSize: 0.72,
        minChildSize: 0.4,
        maxChildSize: 0.95,
        expand: false,
        builder: (context, controller) => _MapCars(
          controller: controller,
          title: title,
          clusterKey: clusterKey,
          count: count,
          minPrice: minPrice,
          filters: filters,
          wholeCity: wholeCity,
        ),
      ),
    );

const _sorts = [
  (value: 'price_asc', label: 'Önce ucuz'),
  (value: 'price_desc', label: 'Önce pahalı'),
  (value: 'year_desc', label: 'Yeni model'),
  (value: 'mileage_asc', label: 'Az kilometre'),
];

class _MapCars extends StatefulWidget {
  const _MapCars({required this.controller, required this.title, required this.clusterKey, required this.count, required this.minPrice, required this.filters, required this.wholeCity});

  final ScrollController controller;
  final String title;
  final String clusterKey;
  final int count;
  final int minPrice;
  final Map<String, String> filters;
  final bool wholeCity;

  @override
  State<_MapCars> createState() => _MapCarsState();
}

class _MapCarsState extends State<_MapCars> {
  final _money = NumberFormat.decimalPattern('tr_TR');
  String _sort = _sorts.first.value;
  late Future<List<Map<String, dynamic>>> _cars = _fetch();

  Future<List<Map<String, dynamic>>> _fetch() => ApiService().fetchMapCars(key: widget.clusterKey, filters: widget.filters, sort: _sort, wholeCity: widget.wholeCity);

  void _sortBy(String value) {
    if (value == _sort) return;
    HapticFeedback.selectionClick();
    setState(() {
      _sort = value;
      _cars = _fetch();
    });
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return FutureBuilder<List<Map<String, dynamic>>>(
      future: _cars,
      builder: (context, snapshot) {
        final waiting = snapshot.connectionState == ConnectionState.waiting;
        final cars = snapshot.data ?? const <Map<String, dynamic>>[];
        return CustomScrollView(
          controller: widget.controller,
          slivers: [
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(20, 0, 8, 0),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(widget.title, style: AppText.display(size: 21, weight: FontWeight.w700)),
                          const SizedBox(height: 5),
                          Text(
                            widget.minPrice > 0 ? '${_money.format(widget.count)} ilan, en düşük ${_money.format(widget.minPrice)} ₺' : '${_money.format(widget.count)} ilan',
                            style: TextStyle(fontSize: 13.5, color: c.muted),
                          ),
                        ],
                      ),
                    ),
                    IconButton(tooltip: 'Kapat', icon: const Icon(Icons.close_rounded), onPressed: () => Navigator.pop(context)),
                  ],
                ),
              ),
            ),
            SliverToBoxAdapter(
              child: SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.fromLTRB(20, 14, 20, 14),
                child: Row(
                  spacing: 8,
                  children: [for (final s in _sorts) _SortPill(label: s.label, selected: s.value == _sort, onTap: () => _sortBy(s.value))],
                ),
              ),
            ),
            if (waiting)
              SliverList.builder(
                itemCount: 5,
                itemBuilder: (context, _) => Container(
                  height: 92,
                  margin: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                  decoration: BoxDecoration(color: c.surface2, borderRadius: BorderRadius.circular(16)),
                ),
              )
            else if (snapshot.hasError)
              SliverToBoxAdapter(
                child: EmptyState(
                  icon: Icons.cloud_off_outlined,
                  title: 'İlanlar yüklenemedi',
                  message: snapshot.error.toString().replaceFirst('Exception: ', ''),
                  actionLabel: 'Tekrar dene',
                  actionIcon: Icons.refresh,
                  onAction: () => setState(() => _cars = _fetch()),
                  compact: true,
                ),
              )
            else if (cars.isEmpty)
              const SliverToBoxAdapter(
                child: EmptyState(icon: Icons.search_off_rounded, title: 'Bu bölgede ilan yok', message: 'Seçtiğin süzgeçlere uyan ilan bulunamadı.', compact: true),
              )
            else
              SliverPadding(
                padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + sheetBottomInset(context)),
                sliver: SliverList.separated(
                  itemCount: cars.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 10),
                  itemBuilder: (context, i) => _MapCarRow(car: cars[i], money: _money),
                ),
              ),
          ],
        );
      },
    );
  }
}

class _SortPill extends StatelessWidget {
  const _SortPill({required this.label, required this.selected, required this.onTap});

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final ink = Theme.of(context).colorScheme.onSurface;
    return Semantics(
      button: true,
      selected: selected,
      child: Material(
        color: selected ? ink : Colors.transparent,
        shape: StadiumBorder(side: BorderSide(color: selected ? ink : c.borderStrong)),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
            child: Text(
              label,
              style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: selected ? Theme.of(context).colorScheme.surface : ink),
            ),
          ),
        ),
      ),
    );
  }
}

class _MapCarRow extends StatelessWidget {
  const _MapCarRow({required this.car, required this.money});

  final Map<String, dynamic> car;
  final NumberFormat money;

  String _known(String key) {
    final value = car[key]?.toString() ?? '';
    return value == 'Bilinmiyor' ? '' : value;
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final id = car['_id']?.toString() ?? '';
    final price = (car['price'] as num?)?.toInt() ?? 0;
    final mileage = (car['mileage'] as num?)?.toInt() ?? 0;
    final drop = car['hasDropped'] == true ? (car['dropAmount'] as num?)?.toInt() ?? 0 : 0;
    final details = [_known('year'), '${money.format(mileage)} km', _known('fuelType'), _known('transmission')].where((t) => t.isNotEmpty);
    return Material(
      color: c.surface2,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: BorderSide(color: c.border)),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: id.isEmpty ? null : () => Navigator.push(context, MaterialPageRoute<void>(builder: (_) => DetailScreen(carId: id))),
        child: Padding(
          padding: const EdgeInsets.all(9),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              ClipRRect(
                borderRadius: BorderRadius.circular(10),
                child: SizedBox(width: 108, height: 81, child: ListingImage(url: car['imageUrl']?.toString() ?? '', cacheWidth: 324)),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(car['title']?.toString() ?? '', style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5, height: 1.3)),
                    const SizedBox(height: 4),
                    Text(details.join('\u00A0· '), style: TextStyle(fontSize: 12, height: 1.4, color: c.muted)),
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 8,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text('${money.format(price)} ₺', style: AppText.num(size: 15.5, weight: FontWeight.w600)),
                        if (drop > 0) Text('${money.format(drop)} ₺ düştü', style: AppText.num(size: 12, color: c.cheap)),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
