import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/widgets/sheet_insets.dart';

/// Haritanın süzgeçleri. Bölge listesine de aynısı gider; yoksa süzülmüş haritada dokunulan bölge bütün ilanları gösterirdi.
class MapFilters {
  const MapFilters({this.brand, this.model, this.city, this.fuel, this.minPrice, this.maxPrice, this.discountOnly = false, this.excludeOutliers = false});

  final String? brand;
  final String? model;
  final String? city;
  final String? fuel;
  final int? minPrice;
  final int? maxPrice;
  final bool discountOnly;
  final bool excludeOutliers;

  Map<String, String> get params => {
        'brand': ?brand,
        if (brand != null) 'model': ?model,
        'city': ?city,
        'fuel': ?fuel,
        if (minPrice != null) 'minPrice': '$minPrice',
        if (maxPrice != null) 'maxPrice': '$maxPrice',
        if (discountOnly) 'discountOnly': 'true',
        if (excludeOutliers) 'excludeOutliers': 'true',
      };

  /// Listenin üstünde tek dokunuşla kalkan açık süzgeçler: yazısı ve kaldırılmış hali.
  List<({String label, MapFilters without})> get active {
    final money = NumberFormat.decimalPattern('tr_TR');
    MapFilters drop({bool brand = false, bool model = false, bool city = false, bool fuel = false, bool price = false, bool discount = false, bool outliers = false}) => MapFilters(
          brand: brand ? null : this.brand,
          model: brand || model ? null : this.model,
          city: city ? null : this.city,
          fuel: fuel ? null : this.fuel,
          minPrice: price ? null : minPrice,
          maxPrice: price ? null : maxPrice,
          discountOnly: !discount && discountOnly,
          excludeOutliers: !outliers && excludeOutliers,
        );
    return [
      if (brand != null) (label: brand!, without: drop(brand: true)),
      if (brand != null && model != null) (label: model!, without: drop(model: true)),
      if (city != null) (label: city!, without: drop(city: true)),
      if (fuel != null) (label: fuel!, without: drop(fuel: true)),
      if (minPrice != null || maxPrice != null)
        (
          label: minPrice == null
              ? 'En çok ${money.format(maxPrice)} ₺'
              : maxPrice == null
                  ? 'En az ${money.format(minPrice)} ₺'
                  : '${money.format(minPrice)} – ${money.format(maxPrice)} ₺',
          without: drop(price: true),
        ),
      if (discountOnly) (label: 'Fiyatı düşenler', without: drop(discount: true)),
      if (excludeOutliers) (label: 'Aykırı fiyatlar gizli', without: drop(outliers: true)),
    ];
  }
}

typedef MapFilterOptions = ({List<String> brands, List<String> cities, List<String> fuels, Map<String, List<String>> models});

/// Süzgeç penceresi; uygulanırsa yeni süzgeçleri, kapatılırsa null döndürür.
Future<MapFilters?> showMapFilters(BuildContext context, MapFilters current, MapFilterOptions options) => showModalBottomSheet<MapFilters>(
      context: context,
      useSafeArea: true,
      isScrollControlled: true,
      builder: (context) => _FilterSheet(current: current, options: options),
    );

class _FilterSheet extends StatefulWidget {
  const _FilterSheet({required this.current, required this.options});

  final MapFilters current;
  final MapFilterOptions options;

  @override
  State<_FilterSheet> createState() => _FilterSheetState();
}

class _FilterSheetState extends State<_FilterSheet> {
  late String? _brand = widget.current.brand;
  late String? _model = widget.current.model;
  late String? _city = widget.current.city;
  late String? _fuel = widget.current.fuel;
  late bool _discountOnly = widget.current.discountOnly;
  late bool _excludeOutliers = widget.current.excludeOutliers;
  late final _min = TextEditingController(text: widget.current.minPrice?.toString() ?? '');
  late final _max = TextEditingController(text: widget.current.maxPrice?.toString() ?? '');

  @override
  void dispose() {
    _min.dispose();
    _max.dispose();
    super.dispose();
  }

  int? _price(TextEditingController field) {
    final value = int.tryParse(field.text.replaceAll(RegExp('[^0-9]'), ''));
    return value == null || value <= 0 ? null : value;
  }

  Widget _select(String label, String all, String? value, List<String> items, ValueChanged<String?>? onChanged, {Key? key}) => DropdownButtonFormField<String?>(
        key: key,
        initialValue: items.contains(value) ? value : null,
        isExpanded: true,
        decoration: InputDecoration(labelText: label, enabled: onChanged != null),
        items: [
          DropdownMenuItem(value: null, child: Text(all)),
          for (final item in items) DropdownMenuItem(value: item, child: Text(item)),
        ],
        onChanged: onChanged,
      );

  Widget _switch(String title, String note, bool value, ValueChanged<bool> onChanged) {
    final c = AppColors.of(context);
    return SwitchListTile(
      contentPadding: EdgeInsets.zero,
      title: Text(title, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
      subtitle: Text(note, style: TextStyle(fontSize: 12.5, color: c.muted)),
      value: value,
      onChanged: onChanged,
    );
  }

  @override
  Widget build(BuildContext context) {
    final models = widget.options.models[_brand] ?? const <String>[];
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 0, 20, sheetBottomInset(context) + 16),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(child: Text('Haritayı süz', style: AppText.display(size: 20, weight: FontWeight.w700))),
                TextButton(onPressed: () => Navigator.pop(context, const MapFilters()), child: const Text('Temizle')),
              ],
            ),
            const SizedBox(height: 14),
            _select('Marka', 'Bütün markalar', _brand, widget.options.brands, (v) => setState(() {
                  _brand = v;
                  _model = null;
                })),
            const SizedBox(height: 12),
            _select('Model', _brand == null ? 'Önce marka seç' : 'Bütün modeller', _model, models, models.isEmpty ? null : (v) => setState(() => _model = v), key: ValueKey('model-$_brand-${models.length}')),
            const SizedBox(height: 12),
            _select('Şehir', 'Bütün iller', _city, widget.options.cities, (v) => setState(() => _city = v)),
            const SizedBox(height: 12),
            _select('Yakıt', 'Bütün yakıtlar', _fuel, widget.options.fuels, (v) => setState(() => _fuel = v)),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(child: TextField(controller: _min, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'En az ₺'))),
                const SizedBox(width: 12),
                Expanded(child: TextField(controller: _max, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'En çok ₺'))),
              ],
            ),
            const SizedBox(height: 8),
            _switch('Fiyatı düşenler', 'Yalnız fiyatı inen ilanlar', _discountOnly, (v) => setState(() => _discountOnly = v)),
            _switch('Aykırı fiyatları gizle', 'Modeline göre olağan dışı bulunan fiyatlar görünmez', _excludeOutliers, (v) => setState(() => _excludeOutliers = v)),
            const SizedBox(height: 16),
            SizedBox(
              width: double.infinity,
              child: FilledButton(
                onPressed: () {
                  HapticFeedback.lightImpact();
                  Navigator.pop(
                    context,
                    MapFilters(
                      brand: _brand,
                      model: _brand == null ? null : _model,
                      city: _city,
                      fuel: _fuel,
                      minPrice: _price(_min),
                      maxPrice: _price(_max),
                      discountOnly: _discountOnly,
                      excludeOutliers: _excludeOutliers,
                    ),
                  );
                },
                child: const Text('Uygula'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
