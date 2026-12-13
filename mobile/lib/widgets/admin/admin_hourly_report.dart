import 'package:flutter/material.dart';
import 'package:otopiyasa/screens/detail_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';
import 'package:otopiyasa/widgets/listing_image.dart';
import 'package:otopiyasa/widgets/sheet_insets.dart';

const _sourceLabels = <String, String>{
  'arabam': 'Arabam',
  'dod': 'DOD',
  'otokoc': 'Otokoç',
  'otoplus': 'Otoplus',
  'otomerkezi': 'Otomerkezi',
  'carvak': 'Carvak',
  'vavacars': 'VavaCars',
  'ikinciyeni': 'İkinciyeni',
};

int _n(dynamic v) => (v as num?)?.toInt() ?? 0;

/// Web panelindeki "Saat saat tarama ve güncelleme raporu": 7/24 motorun son 48 saatlik kaydı, tarih süzgeciyle
/// (Bugün · Dün · Gün seç · Tümü). Satıra dokununca o saatte eklenen, fiyatı / bilgisi değişen ve arşive giden ilanlar açılır.
class AdminHourlyReport extends StatefulWidget {
  const AdminHourlyReport({super.key, required this.hourly});

  /// /api/admin/daemon-stats içindeki `hourly` (yeniden eskiye).
  final List<Map<String, dynamic>> hourly;

  @override
  State<AdminHourlyReport> createState() => _AdminHourlyReportState();
}

class _AdminHourlyReportState extends State<AdminHourlyReport> {
  static const _pageSize = 12;

  /// Seçili gün (GG.AA.YYYY); null → tümü. Web panelindeki gibi bugünle açılır.
  String? _day = turkeyToday();
  int _shown = _pageSize;

  List<Map<String, dynamic>> get _filtered =>
      _day == null ? widget.hourly : widget.hourly.where((row) => row['dateStr'] == _day).toList();

  /// Kayıtların gittiği en eski gün: takvim daha eskisini önermesin (orada hiç kayıt yok).
  DateTime? get _firstDate {
    DateTime? first;
    for (final row in widget.hourly) {
      final day = parseTrDay(row['dateStr']?.toString());
      if (day != null && (first == null || day.isBefore(first))) first = day;
    }
    return first;
  }

  @override
  Widget build(BuildContext context) {
    final rows = _filtered;
    final visible = rows.take(_shown).toList();
    final remaining = rows.length - visible.length;
    final c = AppColors.of(context);

    return AdminPanel(
      title: 'Saat saat tarama ve güncelleme',
      subtitle: '${rows.length} saat listeleniyor. Satıra dokununca o saatte eklenen, değişen ve arşive giden ilanlar açılır.',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AdminDayFilter(
            selected: _day,
            onChanged: (day) => setState(() {
              _day = day;
              _shown = _pageSize;
            }),
            countFor: (day) => day == null ? widget.hourly.length : widget.hourly.where((r) => r['dateStr'] == day).length,
            firstDate: _firstDate,
          ),
          const SizedBox(height: 12),
          if (rows.isEmpty)
            AdminEmpty(
              icon: Icons.schedule_outlined,
              title: _day == turkeyToday()
                  ? 'Bugün için henüz saatlik kayıt yok'
                  : _day == turkeyDaysAgo(1)
                      ? 'Dün için saatlik kayıt yok'
                      : _day != null
                          ? '$_day için saatlik kayıt yok'
                          : 'Saatlik kayıt yok',
              message: 'Motor son 48 saatin kaydını tutar. Başka bir gün ya da "Tümü" seçilebilir.',
            )
          else ...[
            for (final row in visible) ...[
              _HourRow(row: row, showDate: _day == null, onTap: () => _openDetail(row)),
              Divider(height: 1, color: c.border),
            ],
            if (remaining > 0)
              TextButton.icon(
                onPressed: () => setState(() => _shown += _pageSize),
                icon: const Icon(Icons.expand_more),
                label: Text('Daha fazla göster (${remaining > _pageSize ? _pageSize : remaining} / $remaining)'),
              ),
          ],
        ],
      ),
    );
  }

  void _openDetail(Map<String, dynamic> row) {
    final id = row['_id']?.toString();
    if (id == null || id.isEmpty) return;
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _SlotDetailSheet(slot: row),
    );
  }
}

class _HourRow extends StatelessWidget {
  const _HourRow({required this.row, required this.showDate, required this.onTap});

  final Map<String, dynamic> row;
  final bool showDate;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    final bySource = (row['bySource'] as Map?) ?? const {};
    final active = bySource.entries
        .where((e) => e.value is Map && (_n((e.value as Map)['scanned']) > 0 || _n((e.value as Map)['updated']) > 0))
        .toList();
    final inserted = _n(row['inserted']);
    final deleted = _n(row['deleted']);

    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 11, horizontal: 2),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    spacing: 8,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text('${row['hourRange'] ?? ''}', style: AppText.num(size: 14, weight: FontWeight.w700)),
                      if (showDate) Text('${row['dateStr'] ?? ''}', style: AppText.num(size: 12, color: c.muted)),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Wrap(
                    spacing: 10,
                    runSpacing: 2,
                    children: [
                      Text('Taranan ${adminNumber(_n(row['scanned']))}', style: TextStyle(fontSize: 12.5, color: c.muted)),
                      Text(inserted > 0 ? '+${adminNumber(inserted)} yeni' : '0 yeni',
                          style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: inserted > 0 ? tone.plus : c.faint)),
                      Text('${adminNumber(_n(row['updated']))} güncel',
                          style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: _n(row['updated']) > 0 ? tone.updated : c.faint)),
                      Text(deleted > 0 ? '−${adminNumber(deleted)} kaldırılan' : '0 kaldırılan',
                          style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: deleted > 0 ? tone.minus : c.faint)),
                    ],
                  ),
                  if (active.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: [
                        for (final e in active)
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                            decoration: BoxDecoration(
                              color: c.surface2,
                              borderRadius: BorderRadius.circular(6),
                              border: Border.all(color: c.border),
                            ),
                            child: Text(
                              '${_sourceLabels[e.key] ?? e.key}: ${adminNumber(_n((e.value as Map)['scanned']))}',
                              style: TextStyle(fontSize: 11.5, color: c.muted, fontWeight: FontWeight.w600),
                            ),
                          ),
                      ],
                    ),
                  ],
                ],
              ),
            ),
            Icon(Icons.chevron_right, color: c.faint),
          ],
        ),
      ),
    );
  }
}

/// Bir saatin ayrıntısı (web panelindeki HourlyDetailModal): özet sayılar, ağ teşhisi ve sekmeler
/// (kaynaklar, kalkan, fiyatı değişen, bilgisi değişen, yeni eklenen).
class _SlotDetailSheet extends StatefulWidget {
  const _SlotDetailSheet({required this.slot});

  final Map<String, dynamic> slot;

  @override
  State<_SlotDetailSheet> createState() => _SlotDetailSheetState();
}

enum _SlotTab { sources, removed, price, details, inserted }

class _SlotDetailSheetState extends State<_SlotDetailSheet> {
  late final Future<Map<String, dynamic>> _future = ApiService().fetchDaemonSlotDetail('${widget.slot['_id']}');
  _SlotTab _tab = _SlotTab.sources;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.85,
      minChildSize: 0.5,
      maxChildSize: 0.95,
      builder: (context, controller) => FutureBuilder<Map<String, dynamic>>(
        future: _future,
        builder: (context, snapshot) {
          final data = snapshot.data;
          final summary = (data?['summary'] as Map?) ?? const {};
          final slot = widget.slot;
          int pick(String real, String fallback) => _n(summary[real]) > 0 ? _n(summary[real]) : _n(summary[fallback] ?? slot[fallback]);
          final scanned = _n(summary['scanned'] ?? slot['scanned']);
          final inserted = pick('realNewCount', 'inserted');
          final updated = _n(summary['updated'] ?? slot['updated']);
          final deleted = pick('realRemovedCount', 'deleted');
          final removedCars = (data?['removedCars'] as List?)?.whereType<Map>().toList() ?? const [];
          final priceChanged = (data?['priceChanged'] as List?)?.whereType<Map>().toList() ?? const [];
          final detailsChanged = (data?['detailsChanged'] as List?)?.whereType<Map>().toList() ?? const [];
          final newCars = (data?['newCars'] as List?)?.whereType<Map>().toList() ?? const [];
          final diagnostics = data?['diagnostics'] as Map?;
          final tone = AdminTone.of(context);

          return ListView(
            controller: controller,
            padding: EdgeInsets.fromLTRB(16, 0, 16, 20 + sheetBottomInset(context)),
            children: [
              Text('${slot['dateStr'] ?? ''} · ${slot['hourRange'] ?? ''}', style: AppText.display(size: 18, weight: FontWeight.w700)),
              const SizedBox(height: 4),
              Text('Bu saat diliminde veritabanında gerçekleşen işlemler', style: TextStyle(fontSize: 12.5, color: c.muted)),
              const SizedBox(height: 14),
              AdminStatGrid(tiles: [
                AdminStatTile(label: 'Taranan ilan', value: adminNumber(scanned)),
                AdminStatTile(label: 'Yeni eklenen', value: '+${adminNumber(inserted)}', color: tone.plus),
                AdminStatTile(label: 'Güncellenen', value: adminNumber(updated), color: tone.updated),
                AdminStatTile(label: 'Temizlenen / satılan', value: '−${adminNumber(deleted)}', color: tone.minus),
              ]),
              if (diagnostics != null) ...[
                const SizedBox(height: 12),
                _DiagnosticsCard(diagnostics: diagnostics),
              ],
              const SizedBox(height: 16),
              AdminChoiceChips<_SlotTab>(
                selected: _tab,
                onChanged: (t) => setState(() => _tab = t),
                options: [
                  (_SlotTab.sources, 'Kaynaklar'),
                  (_SlotTab.removed, 'Kalkan ($deleted)'),
                  (_SlotTab.price, 'Fiyatı değişen (${_n(summary['realPriceChangedCount'] ?? priceChanged.length)})'),
                  (_SlotTab.details, 'Bilgisi değişen (${_n(summary['realDetailsChangedCount'] ?? detailsChanged.length)})'),
                  (_SlotTab.inserted, 'Yeni ($inserted)'),
                ],
              ),
              const SizedBox(height: 14),
              if (snapshot.connectionState != ConnectionState.done)
                const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
              else if (snapshot.hasError)
                Text(snapshot.error.toString().replaceFirst('Exception: ', ''), style: TextStyle(color: c.pricey))
              else
                ..._tabBody(context, removedCars: removedCars, priceChanged: priceChanged, detailsChanged: detailsChanged, newCars: newCars),
            ],
          );
        },
      ),
    );
  }

  List<Widget> _tabBody(
    BuildContext context, {
    required List<Map> removedCars,
    required List<Map> priceChanged,
    required List<Map> detailsChanged,
    required List<Map> newCars,
  }) {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    switch (_tab) {
      case _SlotTab.sources:
        final bySource = (widget.slot['bySource'] as Map?) ?? const {};
        final entries = bySource.entries.where((e) {
          final v = e.value as Map?;
          return v != null && (_n(v['scanned']) + _n(v['inserted']) + _n(v['updated']) + _n(v['deleted'])) > 0;
        }).toList();
        if (entries.isEmpty) {
          return [const AdminEmpty(icon: Icons.hub_outlined, title: 'Bu saatte kaynak kaydı yok')];
        }
        return [
          for (final e in entries)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(child: Text(_sourceLabels[e.key] ?? '${e.key}', style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700))),
                  Flexible(
                    flex: 2,
                    child: Wrap(
                      alignment: WrapAlignment.end,
                      spacing: 10,
                      runSpacing: 2,
                      children: [
                        Text('${adminNumber(_n((e.value as Map)['scanned']))} taranan', style: TextStyle(fontSize: 12.5, color: c.muted)),
                        for (final (key, sign, color) in [('inserted', '+', tone.plus), ('updated', '~', tone.updated), ('deleted', '−', tone.minus)])
                          Text(
                            '$sign${adminNumber(_n((e.value as Map)[key]))}',
                            style: TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w700,
                              color: _n((e.value as Map)[key]) > 0 ? color : c.faint,
                            ),
                          ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          const SizedBox(height: 8),
          Text(
            'Taranan: motorun o saatte açıp kontrol ettiği bağlantı sayısı. Güncellenen: yalnızca fiyatı, açıklaması, hasarı ya da '
            'kilometresi gerçekten değişen ilanlar. Kaldırılan: kaynakta satıldığı ya da yayından kalktığı doğrulanıp arşive taşınan ilanlar.',
            style: TextStyle(fontSize: 11.5, color: c.muted, height: 1.4),
          ),
        ];
      case _SlotTab.removed:
        if (removedCars.isEmpty) return [const AdminEmpty(icon: Icons.inventory_2_outlined, title: 'Bu saatte arşive giden ilan yok')];
        return [for (final car in removedCars) _CarRow(car: car, note: 'Piyasa arşivine taşındı', noteColor: tone.minus)];
      case _SlotTab.price:
        if (priceChanged.isEmpty) return [const AdminEmpty(icon: Icons.price_change_outlined, title: 'Bu saatte fiyat değişimi yok')];
        return [
          for (final car in priceChanged)
            _CarRow(
              car: car,
              note: '${_price(_n(car['previousPrice']))} → ${_price(_n(car['price']))}'
                  '${_n(car['diff']) < 0 ? ' · ${_price(-_n(car['diff']))} indirim' : _n(car['diff']) > 0 ? ' · +${_price(_n(car['diff']))} artış' : ''}',
              noteColor: _n(car['diff']) < 0 ? tone.plus : tone.minus,
            ),
        ];
      case _SlotTab.details:
        if (detailsChanged.isEmpty) return [const AdminEmpty(icon: Icons.edit_note_outlined, title: 'Bu saatte bilgi değişimi yok')];
        return [
          for (final car in detailsChanged)
            _CarRow(
              car: car,
              note: (car['lastDetailChange'] as Map?)?['summary']?.toString() ?? 'Bilgisi güncellendi',
              noteColor: tone.updated,
            ),
        ];
      case _SlotTab.inserted:
        if (newCars.isEmpty) return [const AdminEmpty(icon: Icons.fiber_new_outlined, title: 'Bu saatte yeni ilan yok')];
        return [for (final car in newCars) _CarRow(car: car, note: 'İlk kez eklendi', noteColor: tone.plus)];
    }
  }
}

String _price(int value) => '₺${adminNumber(value)}';

class _CarRow extends StatelessWidget {
  const _CarRow({required this.car, required this.note, required this.noteColor});

  final Map car;
  final String note;
  final Color noteColor;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final id = car['_id']?.toString() ?? '';
    final image = car['imageUrl']?.toString() ?? '';
    final source = _sourceLabels[car['sourceSite']] ?? car['sourceSite']?.toString() ?? '';
    return InkWell(
      borderRadius: BorderRadius.circular(12),
      onTap: id.isEmpty ? null : () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => DetailScreen(carId: id))),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(8),
              child: SizedBox(
                width: 72,
                height: 54,
                child: image.isEmpty
                    ? ColoredBox(color: c.surface2, child: Icon(Icons.directions_car_outlined, color: c.faint))
                    : ListingImage(url: image, cacheWidth: 160),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(car['title']?.toString() ?? 'İlan', style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700, height: 1.3)),
                  const SizedBox(height: 3),
                  Text(
                    [
                      if (car['price'] != null) _price(_n(car['price'])),
                      if ((car['city']?.toString() ?? '').isNotEmpty) car['city'].toString(),
                      if (source.isNotEmpty) source,
                    ].join(' · '),
                    style: TextStyle(fontSize: 12, color: c.muted),
                  ),
                  const SizedBox(height: 3),
                  Text(note, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: noteColor)),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _DiagnosticsCard extends StatelessWidget {
  const _DiagnosticsCard({required this.diagnostics});

  final Map diagnostics;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    final warning = diagnostics['healthStatus'] == 'warning';
    final color = warning ? tone.updated : tone.plus;
    final failed = _n(diagnostics['failedRequests']);
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withValues(alpha: 0.3)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(warning ? Icons.warning_amber_rounded : Icons.check_circle_outline, size: 18, color: color),
              const SizedBox(width: 8),
              Expanded(child: Text('${diagnostics['statusLabel'] ?? ''}', style: TextStyle(fontWeight: FontWeight.w700, color: color))),
            ],
          ),
          if ((diagnostics['explanation']?.toString() ?? '').isNotEmpty) ...[
            const SizedBox(height: 4),
            Text('${diagnostics['explanation']}', style: TextStyle(fontSize: 12, color: c.muted, height: 1.4)),
          ],
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 6,
            children: [
              AdminPill('Başarılı: ${_n(diagnostics['successRequests'])}', color: tone.plus),
              if (failed > 0) AdminPill('Hata / engel: $failed', color: tone.minus),
            ],
          ),
        ],
      ),
    );
  }
}
