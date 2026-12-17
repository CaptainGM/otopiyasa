import 'package:flutter/material.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/admin/admin_activity_chart.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Günlük özet (web panelindeki DailySummaryPanel): bir günde her kaynakta ne değişti ve değişikliği kim yaptı (bekçi, sunucu
/// motoru, elle tarama). Süzgeç: Bugün, Dün, Gün seç, 14 gün; grafikte bir güne dokununca o gün açılır.
class AdminDailyPage extends StatefulWidget {
  const AdminDailyPage({super.key, this.initialDay});

  final String? initialDay;

  static const rangeDays = 14;

  @override
  State<AdminDailyPage> createState() => _AdminDailyPageState();
}

class _AdminDailyPageState extends State<AdminDailyPage> {
  final _api = ApiService();
  late final AdminPoll _poll;

  /// Seçili gün (GG.AA.YYYY); null → son 14 gün.
  late String? _day = widget.initialDay ?? turkeyToday();
  List<Map<String, dynamic>>? _range;
  Map<String, dynamic>? _data;
  String? _dataDay;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
    _poll = AdminPoll(this, const Duration(seconds: 25), _load);
  }

  @override
  void dispose() {
    _poll.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    final day = _day;
    try {
      final results = await Future.wait([
        _api.fetchDailySummary(range: AdminDailyPage.rangeDays),
        if (day != null) _api.fetchDailySummary(date: day),
      ]);
      // Seçim yükleme sürerken değiştiyse günün yanıtı atılır; 14 günün yanıtı yine geçerli.
      if (!mounted) return;
      setState(() {
        _range = adminMaps(results[0]['days']);
        _error = null;
        if (day != null && day == _day) {
          _data = results[1];
          _dataDay = day;
        }
      });
    } catch (e) {
      if (mounted) setState(() => _error = adminError(e));
    }
  }

  void _select(String? day) {
    if (day == _day) return;
    setState(() => _day = day);
    _load();
  }

  static Map<String, int> _sum(Iterable<Object?> deltas) {
    final out = {'added': 0, 'removed': 0, 'updated': 0};
    for (final delta in deltas) {
      if (delta is! Map) continue;
      for (final key in out.keys) {
        out[key] = out[key]! + adminInt(delta[key]);
      }
    }
    return out;
  }

  @override
  Widget build(BuildContext context) {
    final range = _range;
    final days = AdminActivityDay.listOf(range);
    final data = _day != null && _dataDay == _day ? _data : null;

    final Map<String, int>? totals;
    final int? checked;
    final int seconds;
    if (_day == null) {
      totals = range == null ? null : _sum(range.map((d) => (d['totals'] as Map?)?['total']));
      checked = range == null ? null : days.fold<int>(0, (n, d) => n + d.checked);
      seconds = days.fold<int>(0, (n, d) => n + d.checkedSeconds);
    } else {
      final inRange = days.where((d) => d.date == _day).firstOrNull;
      totals = data == null ? null : _sum([(data['totals'] as Map?)?['total']]);
      checked = data == null ? null : (data['watcherChecked'] as num?)?.toInt() ?? inRange?.checked;
      seconds = adminInt(data?['watcherActiveSeconds'] ?? inRange?.checkedSeconds);
    }

    return AdminPage(
      title: 'Günlük özet',
      note: 'Bir günde her kaynakta ne değişti, değişikliği kim yaptı.',
      onRefresh: _load,
      children: [
        AdminDayFilter(
          selected: _day,
          onChanged: _select,
          allLabel: '${AdminDailyPage.rangeDays} gün',
          firstDate: turkeyTodayDate().subtract(const Duration(days: 180)),
        ),
        const SizedBox(height: 14),
        if (_error != null && range == null)
          AdminFailure(_error!, onRetry: _load)
        else ...[
          AdminPanel(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(_day == null ? 'Son ${AdminDailyPage.rangeDays} gün' : '${_day!} ${trWeekdayOf(_day!)}', style: AppText.display(size: 18)),
                const SizedBox(height: 16),
                AdminFigures([
                  AdminFigure('Yeni eklenen', totals == null ? null : '+${adminNumber(totals['added']!)}', level: AdminLevel.ok),
                  AdminFigure('Arşive giden', totals == null ? null : '−${adminNumber(totals['removed']!)}', level: AdminLevel.bad),
                  AdminFigure('Güncellenen', totals == null ? null : adminNumber(totals['updated']!), level: AdminLevel.warn),
                  AdminFigure('Bekçi kontrolü', checked == null ? null : adminNumber(checked),
                      level: AdminLevel.info, note: seconds > 0 ? '${adminDuration(seconds)} çalıştı' : null),
                ]),
                const SizedBox(height: 18),
                if (range == null)
                  const AdminSkeleton(rows: 1, height: 154)
                else
                  AdminActivityChart(days: days, selected: _day, onSelect: _select),
                const SizedBox(height: 8),
                const AdminActivityLegend(),
              ],
            ),
          ),
          if (_day == null) _rangePanel(days, range) else _sourcesPanel(data),
        ],
      ],
    );
  }

  static const _makerNames = [('watcher', 'Bekçi', 'bekçiden'), ('daemon', 'Motor', 'motordan'), ('manual', 'Elle', 'elle taramadan')];

  /// Bir kaydın kimden geldiği: yalnız iş yapanlar yazılır. Hepsini tek yer yaptıysa sayılar yinelenmez.
  Widget _makers(Map? source) {
    final muted = TextStyle(fontSize: 12.5, height: 1.35, color: AppColors.of(context).muted);
    final total = source?['total'];
    for (final (key, _, from) in _makerNames) {
      final own = source?[key];
      if (own is Map && total is Map && !AdminDelta.of(own).isEmpty && ['added', 'removed', 'updated'].every((k) => adminInt(own[k]) == adminInt(total[k]))) {
        return Text('Hepsi $from', style: muted);
      }
    }
    final rows = [
      for (final (key, label, _) in _makerNames)
        if (!AdminDelta.of(source?[key]).isEmpty) (label, AdminDelta.of(source?[key], size: 12.5) as Widget),
    ];
    if (rows.isEmpty) return Text('Değişiklik yok', style: muted);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final (label, value) in rows)
          Padding(
            padding: const EdgeInsets.only(top: 3),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(width: 48, child: Text(label, style: muted)),
                Expanded(child: value),
              ],
            ),
          ),
      ],
    );
  }

  Widget _sourcesPanel(Map<String, dynamic>? data) {
    final c = AppColors.of(context);
    final rows = adminMaps(data?['rows']);
    final unattributed = AdminDelta.of(data?['unattributedManual'], size: 12.5);
    final isToday = _day == turkeyToday();
    return AdminPanel(
      icon: Icons.hub_outlined,
      title: 'Kaynaklara göre',
      note: 'Sağda günün toplamı, altında değişikliği yapanlar.',
      flush: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (data == null)
            Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 16), child: _error == null ? const AdminSkeleton(rows: 5, height: 52) : AdminFailure(_error!, onRetry: _load))
          else if (rows.isEmpty)
            const Padding(padding: EdgeInsets.fromLTRB(16, 0, 16, 8), child: AdminEmpty(icon: Icons.event_busy_outlined, title: 'Bu güne ait kayıt yok'))
          else
            AdminRows([
              for (final row in rows)
                AdminRow(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: Text.rich(
                              TextSpan(children: [
                                TextSpan(text: adminSourceName(row['source']), style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                                TextSpan(text: '  ${adminNumber(adminInt(row['active']))} aktif', style: TextStyle(fontSize: 12.5, color: c.muted)),
                              ]),
                              style: const TextStyle(height: 1.3),
                            ),
                          ),
                          const SizedBox(width: 10),
                          ConstrainedBox(constraints: const BoxConstraints(maxWidth: 170), child: AdminDelta.of(row['total'], bold: true, end: true, size: 13.5)),
                        ],
                      ),
                      const SizedBox(height: 2),
                      _makers(row),
                    ],
                  ),
                ),
              AdminRow(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Expanded(child: Text('Toplam', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700))),
                    AdminDelta.of((data['totals'] as Map?)?['total'], bold: true, end: true, size: 13.5),
                  ],
                ),
              ),
            ]),
          Container(height: 1, color: c.border),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const AdminDeltaLegend(),
                const SizedBox(height: 8),
                Text(
                  'Toplam, veritabanında ${isToday ? 'bugün' : 'o gün'} gerçekten oluşan ve arşive alınan kayıtlardır; kayıt tutmayan betikler yüzünden '
                  'alttaki satırların toplamından büyük olabilir.',
                  style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted),
                ),
                if (!unattributed.isEmpty) ...[
                  const SizedBox(height: 6),
                  AdminFacts([('Kaynağı ayrılamayan elle tarama:', unattributed)]),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _rangePanel(List<AdminActivityDay> days, List<Map<String, dynamic>>? range) {
    final c = AppColors.of(context);
    final byDate = {for (final d in range ?? const <Map<String, dynamic>>[]) d['date']?.toString(): d};
    return AdminPanel(
      icon: Icons.calendar_month_outlined,
      title: 'Gün gün',
      note: 'Bir güne dokununca kaynak kaynak ayrıntısı açılır.',
      flush: true,
      child: range == null
          ? const Padding(padding: EdgeInsets.fromLTRB(16, 0, 16, 16), child: AdminSkeleton(rows: 6, height: 52))
          : days.isEmpty
              ? const Padding(padding: EdgeInsets.fromLTRB(16, 0, 16, 8), child: AdminEmpty(icon: Icons.event_busy_outlined, title: 'Bu aralıkta kayıt yok'))
              : AdminRows([
                  for (final day in days.reversed)
                    AdminRow(
                      chevron: true,
                      onTap: () => _select(day.date),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Row(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Expanded(child: Text(adminDayLabel(day.date), style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, height: 1.3))),
                              const SizedBox(width: 10),
                              ConstrainedBox(
                                constraints: const BoxConstraints(maxWidth: 170),
                                child: AdminDelta(added: day.added, removed: day.removed, updated: day.updated, bold: true, end: true, size: 13.5),
                              ),
                            ],
                          ),
                          const SizedBox(height: 2),
                          _makers(byDate[day.date]?['totals'] as Map?),
                          if (day.checked > 0)
                            Padding(
                              padding: const EdgeInsets.only(top: 3),
                              child: Text('${adminNumber(day.checked)} bekçi kontrolü, ${adminDuration(day.checkedSeconds)} çalışma', style: TextStyle(fontSize: 12.5, color: c.muted)),
                            ),
                        ],
                      ),
                    ),
                ]),
    );
  }
}
