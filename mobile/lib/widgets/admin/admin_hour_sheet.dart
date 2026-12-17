import 'package:flutter/material.dart';
import 'package:otopiyasa/screens/detail_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Motorun bir saatinin ayrıntısı (web panelindeki HourlyDetailModal): sayılar, ağ teşhisi ve o saatte eklenen, fiyatı ya da
/// bilgisi değişen, kaldırılan ilanlar.
Future<void> showAdminHourSheet(BuildContext context, Map<String, dynamic> slot) => showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _HourSheet(slot: slot),
    );

enum _View { sources, inserted, price, details, removed }

class _HourSheet extends StatefulWidget {
  const _HourSheet({required this.slot});

  final Map<String, dynamic> slot;

  @override
  State<_HourSheet> createState() => _HourSheetState();
}

class _HourSheetState extends State<_HourSheet> {
  Map<String, dynamic>? _data;
  String? _error;
  _View _view = _View.sources;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final data = await ApiService().fetchDaemonSlotDetail('${widget.slot['_id']}');
      if (mounted) {
        setState(() {
          _data = data;
          _error = null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = adminError(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final slot = widget.slot;
    final summary = (_data?['summary'] as Map?) ?? const {};
    // Sayaç, veritabanında gerçekten bulunan ilan sayısıdır; kayıt okunana kadar motorun kendi saydığı gösterilir.
    int pick(String real, String fallback) => adminInt(summary[real]) > 0 ? adminInt(summary[real]) : adminInt(summary[fallback] ?? slot[fallback]);
    final inserted = pick('realNewCount', 'inserted');
    final removed = pick('realRemovedCount', 'deleted');
    final price = adminMaps(_data?['priceChanged']);
    final details = adminMaps(_data?['detailsChanged']);
    final priceCount = adminInt(summary['realPriceChangedCount'] ?? price.length);
    final detailCount = adminInt(summary['realDetailsChangedCount'] ?? details.length);
    final diagnostics = _data?['diagnostics'] as Map?;

    return AdminSheet(
      title: '${slot['hourRange'] ?? ''}',
      note: '${slot['dateStr'] ?? ''}, bu saatte veritabanında olanlar',
      children: (context) => [
        AdminFigures([
          AdminFigure('Yeni eklenen', '+${adminNumber(inserted)}', level: AdminLevel.ok),
          AdminFigure('Arşive giden', '−${adminNumber(removed)}', level: AdminLevel.bad),
          AdminFigure('Güncellenen', adminNumber(adminInt(summary['updated'] ?? slot['updated'])), level: AdminLevel.warn),
          AdminFigure('Bakılan', adminNumber(adminInt(summary['scanned'] ?? slot['scanned'])), level: AdminLevel.mute),
        ]),
        if (diagnostics != null) ...[const SizedBox(height: 16), _diagnostics(diagnostics)],
        const SizedBox(height: 18),
        AdminSeg<_View>(
          selected: _view,
          onChanged: (view) => setState(() => _view = view),
          options: [
            const AdminOption(_View.sources, 'Kaynaklar'),
            AdminOption(_View.inserted, 'Yeni', count: inserted),
            AdminOption(_View.price, 'Fiyatı değişen', count: priceCount),
            AdminOption(_View.details, 'Bilgisi değişen', count: detailCount),
            AdminOption(_View.removed, 'Kaldırılan', count: removed),
          ],
        ),
        const SizedBox(height: 14),
        if (_view == _View.sources)
          _sources()
        else if (_data == null)
          _error == null ? const AdminSkeleton(rows: 4, height: 62) : AdminFailure(_error!, onRetry: _load)
        else
          _cars(switch (_view) {
            _View.inserted => adminMaps(_data!['newCars']),
            _View.price => price,
            _View.details => details,
            _ => adminMaps(_data!['removedCars']),
          }),
      ],
    );
  }

  Widget _diagnostics(Map diagnostics) {
    final warning = diagnostics['healthStatus'] == 'warning';
    final failed = adminInt(diagnostics['failedRequests']);
    final text = [
      adminPlain(diagnostics['statusLabel']),
      adminPlain(diagnostics['explanation']),
      '${adminNumber(adminInt(diagnostics['successRequests']))} başarılı istek${failed > 0 ? ', ${adminNumber(failed)} hata ya da engel' : ''}.',
    ].where((s) => s.isNotEmpty).join('\n');
    return AdminNotice(level: warning ? AdminLevel.warn : AdminLevel.ok, text: text);
  }

  Widget _panel(Widget child) => DecoratedBox(
        decoration: BoxDecoration(border: Border.all(color: AppColors.of(context).border), borderRadius: BorderRadius.circular(16)),
        child: child,
      );

  Widget _sources() {
    final c = AppColors.of(context);
    final rows = ((widget.slot['bySource'] as Map?) ?? const {})
        .entries
        .where((e) => e.value is Map && const ['scanned', 'inserted', 'updated', 'deleted'].any((k) => adminInt((e.value as Map)[k]) > 0))
        .toList();
    if (rows.isEmpty) return const AdminEmpty(icon: Icons.hub_outlined, title: 'Bu saatte kaynak kaydı yok');
    return _panel(
      AdminRows(topLine: false, [
        for (final MapEntry(:key, :value) in rows)
          AdminRow(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Text.rich(
                    TextSpan(children: [
                      TextSpan(text: adminSourceName(key), style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                      TextSpan(text: '  ${adminNumber(adminInt((value as Map)['scanned']))} bakılan', style: TextStyle(fontSize: 12.5, color: c.muted)),
                    ]),
                    style: const TextStyle(height: 1.3),
                  ),
                ),
                const SizedBox(width: 10),
                AdminDelta(added: adminInt(value['inserted']), removed: adminInt(value['deleted']), updated: adminInt(value['updated']), end: true),
              ],
            ),
          ),
      ]),
    );
  }

  Widget _cars(List<Map<String, dynamic>> cars) {
    if (cars.isEmpty) {
      return AdminEmpty(
        icon: Icons.directions_car_outlined,
        title: switch (_view) {
          _View.inserted => 'Bu saatte yeni ilan yok',
          _View.price => 'Bu saatte fiyat değişimi yok',
          _View.details => 'Bu saatte bilgi değişimi yok',
          _ => 'Bu saatte kaldırılan ilan yok',
        },
      );
    }
    return _panel(AdminRows(topLine: false, [for (final car in cars) _car(car)]));
  }

  Widget _car(Map<String, dynamic> car) {
    final tone = AdminTone.of(context);
    final id = car['_id']?.toString() ?? '';
    final diff = adminInt(car['diff']);
    final (String note, Color color) = switch (_view) {
      _View.price => (
          '${adminPrice(car['previousPrice'])} → ${adminPrice(car['price'])}'
              '${diff == 0 ? '' : diff < 0 ? '\n${adminNumber(-diff)} TL indirim' : '\n${adminNumber(diff)} TL artış'}',
          diff < 0 ? tone.plus : tone.minus
        ),
      _View.details => (adminPlain((car['lastDetailChange'] as Map?)?['summary'] ?? 'Bilgisi güncellendi'), tone.updated),
      _View.inserted => ('İlk kez eklendi', tone.plus),
      _ => ('Arşive alındı', tone.minus),
    };
    return AdminCarRow(
      title: car['title']?.toString() ?? 'İlan',
      imageUrl: car['imageUrl']?.toString(),
      meta: adminMeta([
        if (_view != _View.price && car['price'] != null) adminPrice(car['price']),
        if ((car['city']?.toString() ?? '').isNotEmpty) car['city'].toString(),
        adminSourceName(car['sourceSite']),
      ]),
      below: Text(note, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, height: 1.4, color: color)),
      onTap: id.isEmpty ? null : () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => DetailScreen(carId: id))),
    );
  }
}
