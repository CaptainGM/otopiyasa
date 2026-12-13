import 'dart:async';

import 'package:flutter/material.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

const _sourceLabels = <String, String>{
  'arabam': 'Arabam',
  'otokoc': 'Otokoç',
  'dod': 'DOD',
  'otoplus': 'Otoplus',
  'otomerkezi': 'Otomerkezi',
  'carvak': 'Carvak',
  'vavacars': 'VavaCars',
  'ikinciyeni': 'İkinciyeni',
};

/// Web panelindeki "Günlük özet" (DailySummaryPanel): seçilen günde her kaynakta bekçinin, 7/24 motorun ve elle
/// yapılan taramaların ne değiştirdiği. Süzgeç: Bugün · Dün · Gün seç · Tümü (son 14 gün, gün gün; bir güne dokununca
/// o günün ayrıntısı açılır). 25 saniyede bir, seçili görünüm korunarak yenilenir.
class AdminDailySummary extends StatefulWidget {
  const AdminDailySummary({super.key, this.refresh});

  /// Üst ekran yenilendiğinde (aşağı çekme, yenile düğmesi) artan sayaç: seçili görünüm yeniden yüklenir.
  final Listenable? refresh;

  static const rangeDays = 14;

  @override
  State<AdminDailySummary> createState() => _AdminDailySummaryState();
}

class _AdminDailySummaryState extends State<AdminDailySummary> {
  final _api = ApiService();

  /// Seçili gün (GG.AA.YYYY); null → son 14 gün.
  String? _day = turkeyToday();
  Map<String, dynamic>? _data;
  String? _dataKey;
  String? _error;
  bool _loading = false;
  int _requestSeq = 0;
  Timer? _timer;

  String get _key => _day ?? 'range';

  @override
  void initState() {
    super.initState();
    widget.refresh?.addListener(_load);
    _loading = true;
    _fetch();
    _timer = Timer.periodic(const Duration(seconds: 25), (_) {
      if (mounted && WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) _load();
    });
  }

  @override
  void didUpdateWidget(covariant AdminDailySummary oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.refresh != widget.refresh) {
      oldWidget.refresh?.removeListener(_load);
      widget.refresh?.addListener(_load);
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    widget.refresh?.removeListener(_load);
    super.dispose();
  }

  Future<void> _load() async {
    if (!mounted) return;
    setState(() => _loading = true);
    await _fetch();
  }

  /// Seçili görünümü (gün ya da son 14 gün) getirir. Seçim yükleme sürerken değişirse eski yanıt atılır.
  Future<void> _fetch() async {
    final key = _key;
    final seq = ++_requestSeq;
    try {
      final day = _day;
      final data = day == null
          ? await _api.fetchDailySummary(range: AdminDailySummary.rangeDays)
          : await _api.fetchDailySummary(date: day);
      if (!mounted || seq != _requestSeq) return;
      setState(() {
        _data = data;
        _dataKey = key;
        _error = null;
      });
    } catch (e) {
      if (!mounted || seq != _requestSeq) return;
      setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted && seq == _requestSeq) setState(() => _loading = false);
    }
  }

  void _select(String? day) {
    if (day == _day) return;
    setState(() => _day = day);
    _load();
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final data = _dataKey == _key ? _data : null;
    final isRange = _day == null;
    final title = isRange ? 'Günlük özet (son ${AdminDailySummary.rangeDays} gün)' : 'Günlük özet (${_day!})';

    return AdminPanel(
      title: title,
      subtitle: isRange ? 'Gün gün ne değişti, kim yaptı' : 'O gün her kaynakta ne değişti, kim yaptı',
      trailing: _loading
          ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
          : null,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AdminDayFilter(
            selected: _day,
            onChanged: _select,
            allLabel: 'Tümü (son ${AdminDailySummary.rangeDays} gün)',
            firstDate: turkeyTodayDate().subtract(const Duration(days: 180)),
          ),
          const SizedBox(height: 12),
          const _Legend(),
          const SizedBox(height: 12),
          if (data == null && _error != null)
            Text('Günlük özet alınamadı: $_error', style: TextStyle(color: c.pricey, fontSize: 13))
          else if (data == null)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 24),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (isRange)
            _RangeView(data: data, onOpenDay: _select)
          else
            _DayView(data: data, isToday: _day == turkeyToday()),
        ],
      ),
    );
  }
}

class _Legend extends StatelessWidget {
  const _Legend();

  @override
  Widget build(BuildContext context) {
    final tone = AdminTone.of(context);
    final c = AppColors.of(context);
    Widget item(String mark, Color color, String text) => Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(mark, style: TextStyle(fontSize: 16, fontWeight: FontWeight.w900, color: color, height: 1)),
            const SizedBox(width: 5),
            Text(text, style: TextStyle(fontSize: 12, color: c.muted)),
          ],
        );
    return Wrap(
      spacing: 14,
      runSpacing: 6,
      children: [
        item('+', tone.plus, 'yeni eklenen'),
        item('−', tone.minus, 'arşive alınan / kalkan'),
        item('~', tone.updated, 'güncellenen'),
      ],
    );
  }
}

int _n(dynamic v) => (v as num?)?.toInt() ?? 0;

/// Tek gün: kaynak başına aktif ilan ve bekçi / otonom / manuel / toplam değişim.
class _DayView extends StatelessWidget {
  const _DayView({required this.data, required this.isToday});

  final Map<String, dynamic> data;
  final bool isToday;

  static const _columns = [('Bekçi', 'watcher'), ('Otonom', 'daemon'), ('Manuel', 'manual'), ('Toplam', 'total')];

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final rows = (data['rows'] as List?)?.whereType<Map>().toList() ?? const [];
    final totals = (data['totals'] as Map?) ?? const {};
    final unattributed = data['unattributedManual'] as Map?;
    final hasUnattributed =
        unattributed != null && _n(unattributed['added']) + _n(unattributed['removed']) + _n(unattributed['updated']) > 0;
    final headStyle = TextStyle(fontSize: 11.5, color: c.muted, fontWeight: FontWeight.w700);

    Widget tableRow({required Widget label, required List<Widget> cells, EdgeInsets padding = const EdgeInsets.symmetric(vertical: 8)}) {
      return Padding(
        padding: padding,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(flex: 9, child: label),
            for (final cell in cells) Expanded(flex: 6, child: Align(alignment: Alignment.topRight, child: cell)),
          ],
        ),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        tableRow(
          padding: const EdgeInsets.only(bottom: 6),
          label: Text(isToday ? 'Kaynak · aktif şu an' : 'Kaynak · gün sonu aktif', style: headStyle),
          cells: [for (final col in _columns) Text(col.$1, style: headStyle)],
        ),
        Divider(height: 1, color: c.border),
        for (final row in rows) ...[
          tableRow(
            label: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // Kaynak adı tek kelime: 320 dp'de "Otomerke / zi" diye bölünmesin, sığmazsa biraz küçülür.
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(
                    _sourceLabels[row['source']] ?? '${row['source']}',
                    maxLines: 1,
                    softWrap: false,
                    style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
                  ),
                ),
                const SizedBox(height: 1),
                Text('${adminNumber(_n(row['active']))} aktif', style: AppText.num(size: 11.5, color: c.muted)),
              ],
            ),
            cells: [for (final col in _columns) AdminDelta.of(row[col.$2] as Map?, bold: col.$2 == 'total', size: 12.5)],
          ),
          Divider(height: 1, color: c.border),
        ],
        tableRow(
          padding: const EdgeInsets.only(top: 10, bottom: 4),
          label: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('Tümü', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w900)),
              Text(
                '${adminNumber(rows.fold<int>(0, (sum, r) => sum + _n(r['active'])))} aktif',
                style: AppText.num(size: 11.5, color: c.muted),
              ),
            ],
          ),
          cells: [for (final col in _columns) AdminDelta.of(totals[col.$2] as Map?, bold: true, size: 12.5)],
        ),
        const SizedBox(height: 10),
        Text(
          'Bekçi: evdeki bilgisayar (yalnız Arabam). Otonom: 7/24 sunucu motoru. Manuel: scrape.bat ve panelden elle yapılanlar. '
          'Toplam: veritabanında ${isToday ? 'bugün' : 'o gün'} gerçekten oluşan ve arşive alınan kayıtlar; ilk üç sütunun '
          'toplamından fazlaysa fark kayıt tutmayan betiklerden gelir. ~ güncellenen için gerçek sayaç yoktur, sütunların toplamıdır.'
          '${hasUnattributed ? ' Kaynağı ayrılamayan manuel kayıtlar: +${_n(unattributed['added'])} −${_n(unattributed['removed'])} ~${_n(unattributed['updated'])}.' : ''}',
          style: TextStyle(fontSize: 11.5, color: c.muted, height: 1.4),
        ),
      ],
    );
  }
}

/// Son 14 gün: her gün bir satır (bekçi kontrol / süre, otonom, manuel, toplam); satıra dokununca o gün açılır.
class _RangeView extends StatelessWidget {
  const _RangeView({required this.data, required this.onOpenDay});

  final Map<String, dynamic> data;
  final ValueChanged<String> onOpenDay;

  Map<String, int> _sum(List<Map> days, String key) {
    var added = 0, removed = 0, updated = 0;
    for (final d in days) {
      final delta = ((d['totals'] as Map?)?[key] as Map?) ?? const {};
      added += _n(delta['added']);
      removed += _n(delta['removed']);
      updated += _n(delta['updated']);
    }
    return {'added': added, 'removed': removed, 'updated': updated};
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    // En yeni gün üstte. Tarihe göre sıralanır: GG.AA.YYYY metin olarak sıralanırsa ay dönümünde 30.11, 13.12'nin
    // önüne geçer (eski sunucu sürümü böyle dönüyordu).
    final days = (data['days'] as List?)?.whereType<Map>().toList() ?? <Map>[];
    int dayKey(Map d) => parseTrDay(d['date']?.toString() ?? '')?.millisecondsSinceEpoch ?? 0;
    days.sort((a, b) => dayKey(b).compareTo(dayKey(a)));
    final today = turkeyToday();
    if (days.isEmpty) {
      return const AdminEmpty(icon: Icons.event_busy_outlined, title: 'Bu aralıkta kayıt yok');
    }
    final checked = days.fold<int>(0, (s, d) => s + _n(d['watcherChecked']));
    final seconds = days.fold<int>(0, (s, d) => s + _n(d['watcherActiveSeconds']));

    Widget dayRow({
      required String title,
      String? tag,
      required String watcher,
      required Map daemon,
      required Map manual,
      required Map total,
      VoidCallback? onTap,
      bool bold = false,
    }) {
      return InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(10),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 2),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Wrap(
                      spacing: 8,
                      runSpacing: 2,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(title, style: TextStyle(fontSize: 14, fontWeight: bold ? FontWeight.w900 : FontWeight.w700)),
                        if (tag != null) AdminPill(tag, color: AdminTone.of(context).plus),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text('Bekçi $watcher', style: TextStyle(fontSize: 12, color: c.muted)),
                    const SizedBox(height: 3),
                    Wrap(
                      spacing: 6,
                      runSpacing: 2,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text('Otonom', style: TextStyle(fontSize: 12, color: c.muted)),
                        AdminDelta.of(daemon, vertical: false, size: 12),
                        Text('· Manuel', style: TextStyle(fontSize: 12, color: c.muted)),
                        AdminDelta.of(manual, vertical: false, size: 12),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text('Toplam', style: TextStyle(fontSize: 11, color: c.faint, fontWeight: FontWeight.w600)),
                  const SizedBox(height: 2),
                  AdminDelta.of(total, bold: true, size: 13),
                ],
              ),
              if (onTap != null) ...[
                const SizedBox(width: 4),
                Padding(padding: const EdgeInsets.only(top: 14), child: Icon(Icons.chevron_right, size: 18, color: c.faint)),
              ],
            ],
          ),
        ),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final d in days) ...[
          dayRow(
            title: '${d['date']} · ${trWeekdayOf('${d['date']}')}',
            tag: d['date'] == today ? 'bugün' : null,
            watcher: _n(d['watcherChecked']) == 0
                ? '—'
                : '${adminNumber(_n(d['watcherChecked']))} kontrol · ${adminDuration(_n(d['watcherActiveSeconds']))}',
            daemon: ((d['totals'] as Map?)?['daemon'] as Map?) ?? const {},
            manual: ((d['totals'] as Map?)?['manual'] as Map?) ?? const {},
            total: ((d['totals'] as Map?)?['total'] as Map?) ?? const {},
            onTap: () => onOpenDay('${d['date']}'),
          ),
          Divider(height: 1, color: c.border),
        ],
        dayRow(
          title: 'Tümü (${days.length} gün)',
          watcher: '${adminNumber(checked)} kontrol · ${adminDuration(seconds)}',
          daemon: _sum(days, 'daemon'),
          manual: _sum(days, 'manual'),
          total: _sum(days, 'total'),
          bold: true,
        ),
        const SizedBox(height: 6),
        Text(
          'Bir güne dokununca o günün kaynak bazlı ayrıntısı açılır. + ve − veritabanında o gün gerçekten oluşan ve arşive '
          'alınan kayıtlardır; ~ güncellenen için gerçek sayaç yoktur, sütunların toplamıdır.'
          '${data['hasData'] == false ? ' Seçilen aralıkta kayıt bulunamadı.' : ''}',
          style: TextStyle(fontSize: 11.5, color: c.muted, height: 1.4),
        ),
      ],
    );
  }
}
