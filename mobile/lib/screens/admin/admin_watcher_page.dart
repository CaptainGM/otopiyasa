import 'package:flutter/material.dart';
import 'package:otopiyasa/screens/admin/admin_unverified_page.dart';
import 'package:otopiyasa/screens/detail_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

AdminLevel adminWatcherLevel(String? state) => switch (state) {
      'online' => AdminLevel.ok,
      'paused' => AdminLevel.warn,
      _ => AdminLevel.mute,
    };

/// Evdeki bilgisayarda arka planda çalışan ilan doğrulayıcı (web panelindeki HomeWatcherPanel): canlı durum, bugünün işi, kuyruk,
/// gün gün özet ve son günlük satırları. Bekçi dakikada bir sinyal verir; sinyal 3 dakikadan eskiyse "Kapalı" görünür.
class AdminWatcherPage extends StatefulWidget {
  const AdminWatcherPage({super.key});

  @override
  State<AdminWatcherPage> createState() => _AdminWatcherPageState();
}

class _AdminWatcherPageState extends State<AdminWatcherPage> {
  final _api = ApiService();
  late final AdminPoll _poll;
  Map<String, dynamic>? _data;
  String? _error;
  int _days = 14;

  @override
  void initState() {
    super.initState();
    _load();
    _poll = AdminPoll(this, const Duration(minutes: 1), _load);
  }

  @override
  void dispose() {
    _poll.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    final days = _days;
    try {
      final data = await _api.fetchHomeWatcher(days: days);
      if (mounted && days == _days) {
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
    final data = _data;
    return AdminPage(
      title: 'Bekçi',
      note: 'Evdeki bilgisayar açıkken Arabam ilanlarını kendi sayfasından tek tek doğrular; bilgisayar kapalıyken durur.',
      onRefresh: _load,
      children: data == null
          ? [_error == null ? const AdminSkeleton(rows: 4, height: 120) : AdminFailure(_error!, onRetry: _load)]
          : [_statusPanel(data), _queuePanel(data), _daysPanel(data), AdminLogPanel(title: 'Bekçi günlüğü', lines: AdminLogPanel.linesOf((data['watcher'] as Map?)?['recentLogs']), empty: 'Bekçi henüz günlük yazmadı.')],
    );
  }

  Widget _statusPanel(Map<String, dynamic> data) {
    final watcher = data['watcher'] as Map<String, dynamic>? ?? const {};
    final today = data['today'] as Map<String, dynamic>? ?? const {};
    final state = watcher['state']?.toString();
    final beat = DateTime.tryParse(watcher['lastHeartbeat']?.toString() ?? '');
    final gap = (watcher['gapSeconds'] as num?)?.round() ?? 0;
    // "Kapalı (bilgisayar kapalı ya da uykuda olabilir)": hapta yalnız durum, açıklaması altında.
    final (label, reason) = adminWatcherLabel(watcher['label']);
    final phase = adminPlain(watcher['phase']);
    final host = watcher['host']?.toString() ?? '';
    String count(String key) => adminNumber(adminInt(today[key]));

    return AdminPanel(
      icon: Icons.home_outlined,
      title: 'Durum',
      badge: AdminPill(label, level: adminWatcherLevel(state), dot: true),
      note: [
        if (reason.isNotEmpty) reason else if (phase.isNotEmpty) phase,
        [
          if (host.isNotEmpty) host,
          beat == null ? 'henüz sinyal gelmedi' : 'son sinyal ${relativeTimeTr(beat)}',
          if (state != 'offline' && gap > 0) 'ilan arası yaklaşık $gap sn',
        ].join(', '),
      ].join('\n'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (beat == null) ...[
            const AdminNotice(level: AdminLevel.info, text: 'Bekçiyi kurmak için proje klasöründeki arabam-bekci-kur.bat dosyasına çift tıkla.'),
            const SizedBox(height: 16),
          ],
          AdminFigures([
            AdminFigure('Bugün kontrol', count('checked'), level: AdminLevel.info, note: adminInt(today['activeSeconds']) > 0 ? '${adminDuration(adminInt(today['activeSeconds']))} çalıştı' : null),
            AdminFigure('Yayında çıkan', count('alive'), level: AdminLevel.ok),
            AdminFigure('Arşive giden', '−${count('archived')}', level: AdminLevel.bad),
            AdminFigure('Yeni eklenen', '+${count('inserted')}', level: AdminLevel.ok),
            AdminFigure('Listeden doğrulanan', count('listMatched'), level: AdminLevel.mute, note: '${count('listPages')} liste sayfası'),
            AdminFigure('Vites düzeltmesi', count('listCorrected'), level: AdminLevel.mute),
            AdminFigure('Engel', count('blocked'), level: AdminLevel.warn),
            AdminFigure('Belirsiz', count('uncertain'), level: AdminLevel.warn),
          ]),
        ],
      ),
    );
  }

  Widget _queuePanel(Map<String, dynamic> data) {
    final queue = data['queue'] as Map<String, dynamic>? ?? const {};
    final estimate = queue['estimate'] as Map?;
    final active = adminInt(queue['active']);
    final never = adminInt(queue['neverVerified']);
    return AdminPanel(
      icon: Icons.layers_outlined,
      title: 'Kuyruk',
      note: never == 0
          ? 'Hiç doğrulanmamış ilan kalmadı.'
          : estimate == null
              ? 'Süre tahmini için bekçinin biraz çalışması gerekiyor.'
              : 'Saatte yaklaşık ${adminNumber(adminInt(estimate['perActiveHour']))} ilanla, hiç doğrulanmamışların bitmesi '
                  '${adminNumber(adminInt(estimate['activeHoursNeeded']))} saat çalışma ister.',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AdminProgress(label: 'Kaynağında doğrulanmış', value: active - never, total: active),
          const SizedBox(height: 16),
          AdminProgress(label: 'Son 24 saatte doğrulanan', value: adminInt(queue['verifiedLast24h']), total: active),
          if (queue['gearVerified'] != null) ...[
            const SizedBox(height: 16),
            AdminProgress(label: 'Vitesi kaynaktan doğrulanmış', value: adminInt(queue['gearVerified']), total: active),
          ],
          if (never > 0) ...[
            const SizedBox(height: 16),
            OutlinedButton(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const AdminUnverifiedPage())),
              child: Text('Kontrol edilmemiş ${adminNumber(never)} ilanı gör', textAlign: TextAlign.center),
            ),
          ],
        ],
      ),
    );
  }

  Widget _daysPanel(Map<String, dynamic> data) {
    final c = AppColors.of(context);
    final days = adminMaps(data['days']);
    return AdminPanel(
      icon: Icons.calendar_month_outlined,
      title: 'Gün gün',
      note: 'Bir güne dokununca o günün saatleri açılır.',
      flush: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
            child: AdminSeg<int>(
              selected: _days,
              onChanged: (days) {
                setState(() => _days = days);
                _load();
              },
              options: const [AdminOption(14, '14 gün'), AdminOption(30, '30 gün'), AdminOption(60, '60 gün'), AdminOption(90, '90 gün')],
            ),
          ),
          if (days.isEmpty)
            const Padding(padding: EdgeInsets.fromLTRB(16, 0, 16, 8), child: AdminEmpty(icon: Icons.event_busy_outlined, title: 'Henüz kayıt yok'))
          else
            AdminRows([
              for (final d in days)
                AdminRow(
                  chevron: true,
                  onTap: () => _openDay(d),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(child: Text(adminDayLabel('${d['dateStr']}'), style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, height: 1.3))),
                          const SizedBox(width: 10),
                          AdminDelta(added: adminInt(d['inserted']), removed: adminInt(d['archived']), bold: true, end: true, size: 13.5),
                        ],
                      ),
                      const SizedBox(height: 3),
                      Text(
                        adminMeta(separator: ', ', [
                          '${adminNumber(adminInt(d['checked']))} kontrol',
                          if (adminInt(d['activeSeconds']) > 0) '${adminDuration(adminInt(d['activeSeconds']))} çalışma',
                          if (adminInt(d['listMatched']) > 0) '${adminNumber(adminInt(d['listMatched']))} listeden',
                          if (adminInt(d['blocked']) > 0) '${adminNumber(adminInt(d['blocked']))} engel',
                        ]),
                        style: TextStyle(fontSize: 12.5, height: 1.35, color: c.muted),
                      ),
                    ],
                  ),
                ),
            ]),
        ],
      ),
    );
  }

  void _openDay(Map<String, dynamic> day) => showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        builder: (_) => _DaySheet(day: day),
      );
}

/// Sunucunun yazdığı durum metnini (durum, açıklama) olarak ayırır.
(String, String) adminWatcherLabel(Object? text) {
  final label = adminPlain(text);
  final match = RegExp(r'^(.*?)\s*\((.+)\)$').firstMatch(label);
  if (match == null) return (label.isEmpty ? 'Bilinmiyor' : label, '');
  final reason = match.group(2)!;
  return (match.group(1)!, '${reason[0].toUpperCase()}${reason.substring(1)}.');
}

/// Bir günün 24 saati: kontrol sayısı çubukla; arşive giden ve yeni ilanlar dokununca satırın altında listelenir.
class _DaySheet extends StatefulWidget {
  const _DaySheet({required this.day});

  final Map<String, dynamic> day;

  @override
  State<_DaySheet> createState() => _DaySheetState();
}

class _DaySheetState extends State<_DaySheet> {
  final _api = ApiService();
  List<Map<String, dynamic>>? _hours;
  String? _error;

  /// Açık ilan listesi: saat ve tür (archived | inserted).
  (int, String)? _open;
  List<Map<String, dynamic>>? _items;

  String get _date => '${widget.day['dateStr']}';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final hours = await _api.fetchHomeWatcherHours(_date);
      if (mounted) {
        setState(() {
          _hours = hours;
          _error = null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = adminError(e));
    }
  }

  Future<void> _toggle(int hour, String kind) async {
    final key = (hour, kind);
    setState(() {
      _open = _open == key ? null : key;
      _items = null;
    });
    if (_open == null) return;
    List<Map<String, dynamic>> items;
    try {
      items = await _api.fetchHomeWatcherItems(_date, hour, kind);
    } catch (_) {
      items = const [];
    }
    if (mounted && _open == key) setState(() => _items = items);
  }

  @override
  Widget build(BuildContext context) {
    final d = widget.day;
    return AdminSheet(
      title: '${adminDayLabel(_date)}, saat saat',
      note: '${adminNumber(adminInt(d['checked']))} kontrol, ${adminDuration(adminInt(d['activeSeconds']))} çalışma',
      children: (context) {
        if (_hours == null) return [_error == null ? const AdminSkeleton(rows: 8, height: 34) : AdminFailure(_error!, onRetry: _load)];
        final rows = adminHourRows(_hours!, nowHour: _date == turkeyToday() ? turkeyNow().hour : null);
        if (rows.isEmpty) return const [AdminEmpty(icon: Icons.schedule, title: 'Saatlik kayıt alınamadı')];
        final max = rows.fold<int>(1, (m, r) => adminInt(r.slot['checked']) > m ? adminInt(r.slot['checked']) : m);
        return [for (final row in rows) _row(row, max)];
      },
    );
  }

  Widget _row(AdminHourRow row, int max) {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    final h = row.slot;
    final hour = adminInt(h['hour']);
    final clock = SizedBox(width: 50, child: Text(adminClock(hour), style: AppText.num(size: 13, color: c.muted)));

    if (row.idle) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 7),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            clock,
            Expanded(
              child: Text(
                row.until > hour ? '${adminClock((row.until + 1) % 24)} saatine kadar çalışmadı' : 'Çalışmadı',
                style: TextStyle(fontSize: 13, color: c.muted),
              ),
            ),
          ],
        ),
      );
    }

    final checked = adminInt(h['checked']);
    final archived = adminInt(h['archived']);
    final inserted = adminInt(h['inserted']);
    final blocked = adminInt(h['blocked']);
    final paused = adminInt(h['pausedMinutes']);
    final open = _open?.$1 == hour;

    Widget detail(String text, Color color, String kind) {
      final on = _open == (hour, kind);
      return InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: () => _toggle(hour, kind),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 5),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(text, style: AppText.num(size: 13, weight: FontWeight.w600, color: color)),
              Icon(on ? Icons.expand_less : Icons.expand_more, size: 17, color: color),
            ],
          ),
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.only(top: 7, bottom: 3),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              clock,
              Expanded(
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(4),
                  child: LinearProgressIndicator(value: checked / max, minHeight: 9, backgroundColor: c.surface2, color: AppTheme.accent),
                ),
              ),
            ],
          ),
          Padding(
            padding: const EdgeInsets.only(left: 50),
            child: Wrap(
              spacing: 14,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Padding(padding: const EdgeInsets.symmetric(vertical: 5), child: Text('${adminNumber(checked)} kontrol', style: const TextStyle(fontSize: 13))),
                if (archived > 0) detail('−${adminNumber(archived)} arşive', tone.minus, 'archived'),
                if (inserted > 0) detail('+${adminNumber(inserted)} yeni', tone.plus, 'inserted'),
                if (blocked > 0) Text('${adminNumber(blocked)} engel', style: TextStyle(fontSize: 13, color: tone.updated)),
                if (paused > 0) Text('${adminNumber(paused)} dk mola', style: TextStyle(fontSize: 13, color: tone.updated)),
              ],
            ),
          ),
          if (open)
            Container(
              margin: const EdgeInsets.only(top: 4, bottom: 10),
              decoration: BoxDecoration(border: Border.all(color: c.border), borderRadius: BorderRadius.circular(16)),
              child: _items == null
                  ? const Padding(padding: EdgeInsets.all(14), child: AdminSkeleton(rows: 3, height: 54))
                  : _items!.isEmpty
                      ? Padding(padding: const EdgeInsets.all(16), child: Text('Bu saatin ilanları bulunamadı.', style: TextStyle(fontSize: 13, color: c.muted)))
                      : AdminRows(topLine: false, [for (final item in _items!) _item(item)]),
            ),
        ],
      ),
    );
  }

  Widget _item(Map<String, dynamic> item) {
    final id = item['_id']?.toString() ?? '';
    return AdminCarRow(
      title: item['title']?.toString() ?? '${item['brand'] ?? ''} ${item['model'] ?? ''}',
      imageUrl: item['imageUrl']?.toString(),
      meta: adminMeta([
        [item['brand'], item['model'], item['year']].where((v) => v != null).join(' '),
        adminPrice(item['price']),
        adminPlain(item['removedReason']),
      ]),
      onTap: id.isEmpty ? null : () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => DetailScreen(carId: id))),
    );
  }
}

String adminClock(int hour) => '${hour.toString().padLeft(2, '0')}:00';

/// Saat listesinin bir satırı; art arda çalışılmayan saatler tek satırda toplanır ([until]: son boş saat).
class AdminHourRow {
  AdminHourRow(this.slot, this.until, {required this.idle});

  final Map<String, dynamic> slot;
  int until;
  final bool idle;
}

/// [nowHour] verilirse (bugün) henüz gelmemiş saatler listelenmez.
List<AdminHourRow> adminHourRows(List<Map<String, dynamic>> hours, {int? nowHour}) {
  final rows = <AdminHourRow>[];
  for (final slot in hours) {
    final hour = adminInt(slot['hour']);
    if (nowHour != null && hour > nowHour) continue;
    final idle = adminInt(slot['checked']) == 0 && adminInt(slot['batches']) == 0;
    if (idle && rows.isNotEmpty && rows.last.idle) {
      rows.last.until = hour;
    } else {
      rows.add(AdminHourRow(slot, hour, idle: idle));
    }
  }
  return rows;
}
