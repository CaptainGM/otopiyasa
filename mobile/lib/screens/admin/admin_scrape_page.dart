import 'package:flutter/material.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Elle taramanın hangi kaynaklara baktığı: "Otokoç, DOD", "5 tur" ya da "Bütün kaynaklar".
String adminScrapeSources(Map log) {
  final keys = (log['bySource'] as Map? ?? const {}).keys.map((k) => k.toString()).toList();
  if (keys.any((k) => k.startsWith('Tur'))) return '${keys.length} tur';
  final source = log['source']?.toString() ?? '';
  if (source == 'all' || (keys.isEmpty && source.isEmpty)) return 'Bütün kaynaklar';
  return (keys.isEmpty ? [source] : keys).map(adminSourceName).join(', ');
}

/// Aracın o taramada başına gelen: inserted, updated ya da deleted. Eski kayıtlarda `action` yok; işin türünden çıkarılır.
String adminScrapeAction(Map car, Map log) {
  final action = car['action']?.toString() ?? '';
  if (action.isNotEmpty) return action;
  if (car['status'] == 'removed' || (car['reason']?.toString() ?? '').isNotEmpty) return 'deleted';
  final (inserted, updated, deleted) = (adminInt(log['inserted']), adminInt(log['updated']), adminInt(log['deleted']));
  if (RegExp('zenginleştir|güncelle', caseSensitive: false).hasMatch(log['label']?.toString() ?? '') || (updated > 0 && inserted == 0)) return 'updated';
  return deleted > 0 && inserted == 0 && updated == 0 ? 'deleted' : 'inserted';
}

/// Elle tarama (web panelindeki ScrapePanel): işleri başlatma, bugünün toplamı ve tarama kayıtları.
class AdminScrapePage extends StatefulWidget {
  const AdminScrapePage({super.key});

  @override
  State<AdminScrapePage> createState() => _AdminScrapePageState();
}

class _AdminScrapePageState extends State<AdminScrapePage> {
  static const _jobs = <({String source, int limit, String? mode, IconData icon, String title, String note})>[
    (source: 'all', limit: 50, mode: null, icon: Icons.add, title: 'Yeni ilan tara', note: '8 kaynağın ilk sayfalarına bakar, sitede olmayanı ekler.'),
    (source: 'all', limit: 20, mode: 'price-refresh', icon: Icons.sync, title: 'Fiyatları eşitle', note: 'Var olan ilanların fiyatını kaynağıyla karşılaştırır.'),
    (source: 'all', limit: 20, mode: 'rare-model', icon: Icons.layers_outlined, title: 'Az ilanlı modelleri doldur', note: 'Sitede az örneği olan modelleri arar; fiyat tahmini güçlenir.'),
    (source: 'arabam', limit: 25, mode: 'enrich-arabam', icon: Icons.photo_library_outlined, title: 'Galeri ve ayrıntı tamamla', note: '25 ilanın fotoğraf, açıklama ve hasar bilgisini yeniden okur.'),
  ];
  static const _singles = [('otokoc', 30), ('dod', 25), ('ikinciyeni', 25), ('vavacars', 30), ('otoplus', 30), ('otomerkezi', 30), ('carvak', 20), ('arabam', 20)];

  final _api = ApiService();
  List<Map<String, dynamic>>? _logs;
  Map? _today;
  String? _error;

  /// Çalışan işin anahtarı (aynı anda tek iş).
  String? _running;
  ({AdminLevel level, String text})? _result;
  String? _day;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final data = await _api.fetchManualScrapeReport();
      if (!mounted) return;
      setState(() {
        _logs = adminMaps(data['logs']);
        _today = data['today'] as Map?;
      });
    } catch (e) {
      if (mounted) setState(() => _error = adminError(e));
    }
  }

  static String _key(String source, int limit, String? mode) => '${mode ?? source}-$limit';

  Future<void> _run(String source, int limit, [String? mode]) async {
    if (_running != null) return;
    setState(() {
      _running = _key(source, limit, mode);
      _result = null;
    });
    ({AdminLevel level, String text}) result;
    try {
      final data = await _api.triggerScrape(source: source, limit: limit, mode: mode);
      final message = adminPlain(data['message']);
      result = (
        level: AdminLevel.ok,
        text: '${message.isEmpty ? 'İşlem bitti.' : message} ${adminNumber(adminInt(data['inserted']))} yeni, ${adminNumber(adminInt(data['updated']))} güncellenen ilan.',
      );
    } catch (e) {
      result = (level: AdminLevel.bad, text: adminError(e));
    }
    if (!mounted) return;
    setState(() {
      _running = null;
      _result = result;
    });
    if (result.level == AdminLevel.ok) await _load();
  }

  static String _duration(Object? seconds) {
    final value = (seconds as num?) ?? 0;
    return value > 0 && value < 1 ? '1 sn altı' : adminDuration(value);
  }

  @override
  Widget build(BuildContext context) => AdminPage(
        title: 'Elle tarama',
        note: 'Aynı anda tek iş çalışır. Bitince sonucu burada ve aşağıdaki kayıtlarda görünür.',
        onRefresh: _load,
        children: [_startPanel(), _todayPanel(), _logPanel()],
      );

  Widget _startPanel() {
    final result = _result;
    return AdminPanel(
      icon: Icons.radar,
      title: 'Tarama başlat',
      flush: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AdminRows([for (final job in _jobs) _jobRow(job.source, job.limit, job.mode, job.icon, job.title, job.note)]),
          Divider(height: 1, color: AppColors.of(context).border),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('Tek kaynak tara', style: TextStyle(fontSize: 13, color: AppColors.of(context).muted)),
                const SizedBox(height: 9),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final (source, limit) in _singles)
                      AdminAction(
                        _running == _key(source, limit, null) ? '${adminSourceName(source)} taranıyor…' : adminSourceName(source),
                        onPressed: _running != null ? null : () => _run(source, limit),
                      ),
                  ],
                ),
                if (result != null) ...[const SizedBox(height: 14), AdminNotice(level: result.level, text: result.text, onClose: () => setState(() => _result = null))],
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _jobRow(String source, int limit, String? mode, IconData icon, String title, String note) {
    final c = AppColors.of(context);
    final running = _running == _key(source, limit, mode);
    final locked = _running != null && !running;
    return Opacity(
      opacity: locked ? 0.5 : 1,
      child: AdminRow(
        onTap: _running != null ? null : () => _run(source, limit, mode),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SizedBox(
              width: 36,
              height: 36,
              child: running ? const Padding(padding: EdgeInsets.all(8), child: CircularProgressIndicator(strokeWidth: 2.4)) : AdminIconTile(icon),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(running ? '$title: çalışıyor…' : title, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, height: 1.3)),
                  const SizedBox(height: 2),
                  Text(note, style: TextStyle(fontSize: 13, height: 1.4, color: c.muted)),
                ],
              ),
            ),
            const SizedBox(width: 8),
            Padding(padding: const EdgeInsets.only(top: 7), child: Icon(Icons.play_arrow_rounded, size: 22, color: running ? Colors.transparent : adminAccentText(context))),
          ],
        ),
      ),
    );
  }

  Widget _todayPanel() {
    String? count(String key) => _today == null ? null : adminNumber(adminInt(_today![key]));
    final seconds = (_today?['durationSeconds'] as num?) ?? 0;
    return AdminPanel(
      icon: Icons.today_outlined,
      title: 'Bugün elle yapılanlar',
      child: AdminFigures([
        AdminFigure('Yeni eklenen', _today == null ? null : '+${count('inserted')}', level: AdminLevel.ok),
        AdminFigure('Güncellenen', count('updated'), level: AdminLevel.warn),
        AdminFigure('Bakılan', count('scanned'), level: AdminLevel.mute),
        AdminFigure('Tarama', count('operations'), level: AdminLevel.info, note: seconds > 0 ? '${_duration(seconds)} sürdü' : null),
      ]),
    );
  }

  Widget _logPanel() {
    final logs = _logs;
    final shown = logs?.where((log) => _day == null || turkeyDayOfIso(log['createdAt']?.toString()) == _day).toList();
    final oldest = logs == null || logs.isEmpty ? null : parseTrDay(turkeyDayOfIso(logs.last['createdAt']?.toString()));
    return AdminPanel(
      icon: Icons.receipt_long_outlined,
      title: 'Tarama kayıtları',
      note: 'Kim, ne zaman, hangi kaynağı taradı. Dokununca işlenen araçlar açılır.',
      flush: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 14), child: AdminDayFilter(selected: _day, firstDate: oldest, onChanged: (value) => setState(() => _day = value))),
          if (_error != null) Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 16), child: AdminFailure(_error!, onRetry: _load)),
          if (shown == null && _error == null)
            const Padding(padding: EdgeInsets.fromLTRB(16, 0, 16, 16), child: AdminSkeleton(rows: 4, height: 72))
          else if (shown != null && shown.isEmpty)
            const AdminEmpty(icon: Icons.receipt_long_outlined, title: 'Bu görünümde tarama kaydı yok', message: 'Yukarıdan bir tarama başlatınca kaydı buraya düşer.')
          else if (shown != null)
            AdminRows([for (final log in shown) _logRow(log)]),
        ],
      ),
    );
  }

  Widget _logRow(Map<String, dynamic> log) {
    final c = AppColors.of(context);
    final at = DateTime.tryParse(log['createdAt']?.toString() ?? '');
    final small = TextStyle(fontSize: 12.5, height: 1.4, color: c.muted);
    final status = _scrapeStatus(log['status']);
    return AdminRow(
      chevron: true,
      onTap: () => showModalBottomSheet<void>(context: context, isScrollControlled: true, useSafeArea: true, builder: (_) => _ScrapeDetail(log)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(adminPlain(log['label']), style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, height: 1.3)),
              if (log['status'] != 'success') AdminPill(status.label, level: status.level),
            ],
          ),
          const SizedBox(height: 3),
          Text(adminMeta([adminScrapeSources(log), adminPlain(log['actor']), if (at != null) turkeyDateTimeOf(at)]), style: small),
          const SizedBox(height: 6),
          Wrap(
            spacing: 12,
            runSpacing: 3,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              AdminDelta(added: adminInt(log['inserted']), removed: adminInt(log['deleted']), updated: adminInt(log['updated'])),
              Text('${adminNumber(adminInt(log['scanned']))} bakıldı, ${_duration(log['durationSeconds'])}', style: small),
            ],
          ),
        ],
      ),
    );
  }
}

({String label, AdminLevel level}) _scrapeStatus(Object? status) => switch (status) {
      'success' => (label: 'Tamamlandı', level: AdminLevel.ok),
      'partial' => (label: 'Yarım kaldı', level: AdminLevel.warn),
      _ => (label: 'Hata', level: AdminLevel.bad),
    };

/// Bir elle taramanın ayrıntısı: sonuç, kaynak ya da tur dökümü ve işlenen araçlar (araçlar ayrı uçtan gelir).
class _ScrapeDetail extends StatefulWidget {
  const _ScrapeDetail(this.log);

  final Map<String, dynamic> log;

  @override
  State<_ScrapeDetail> createState() => _ScrapeDetailState();
}

class _ScrapeDetailState extends State<_ScrapeDetail> {
  static const _actions = <String, ({String label, String one, AdminLevel level})>{
    'inserted': (label: 'Yeni', one: 'Yeni', level: AdminLevel.ok),
    'updated': (label: 'Güncellenen', one: 'Güncellendi', level: AdminLevel.warn),
    'deleted': (label: 'Arşive giden', one: 'Arşive gitti', level: AdminLevel.bad),
  };
  static const _perPage = 24;

  List<Map<String, dynamic>>? _cars;
  String? _error;
  String _action = 'all';
  int _shown = _perPage;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final cars = await ApiService().fetchManualScrapeVehicles(widget.log['_id'].toString());
      if (mounted) setState(() => _cars = cars);
    } catch (e) {
      if (mounted) setState(() => _error = adminError(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final log = widget.log;
    final at = DateTime.tryParse(log['createdAt']?.toString() ?? '');
    final status = _scrapeStatus(log['status']);
    final message = adminPlain(log['message']);
    final label = adminPlain(log['label']);
    final deleted = adminInt(log['deleted']);
    return AdminSheet(
      title: label.isEmpty ? 'Elle tarama' : label,
      note: [if (at != null) turkeyDateTimeOf(at), adminPlain(log['actor'])].where((s) => s.isNotEmpty).join(', '),
      children: (context) => [
        AdminFigures([
          AdminFigure('Yeni eklenen', '+${adminNumber(adminInt(log['inserted']))}', level: AdminLevel.ok),
          AdminFigure('Arşive giden', '−${adminNumber(deleted)}', level: AdminLevel.bad),
          AdminFigure(deleted > 0 ? 'Yayında çıkan' : 'Güncellenen', adminNumber(adminInt(log['updated'])), level: AdminLevel.warn),
          AdminFigure('Bakılan', adminNumber(adminInt(log['scanned'])), level: AdminLevel.mute, note: _AdminScrapePageState._duration(log['durationSeconds'])),
        ]),
        const SizedBox(height: 16),
        AdminNotice(level: status.level, text: message.isEmpty ? '${status.label}.' : '${status.label}. $message'),
        ..._parts(),
        ..._vehicles(),
      ],
    );
  }

  /// Kaynak kaynak ya da tur tur döküm.
  List<Widget> _parts() {
    final bySource = widget.log['bySource'] as Map? ?? const {};
    final rounds = bySource.keys.any((k) => k.toString().startsWith('Tur'));
    if (bySource.length < 2) return const [];
    return [
      const SizedBox(height: 18),
      AdminGroupTitle(rounds ? '${bySource.length} tur' : 'Kaynaklar'),
      AdminPanel(
        flush: true,
        child: AdminRows(topLine: false, [
          for (final MapEntry(:key, :value) in bySource.entries)
            AdminRow(
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(adminSourceName(key), style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
                        Text('${adminNumber(adminInt((value as Map)['scanned'] ?? value['fetched']))} bakıldı', style: TextStyle(fontSize: 12.5, height: 1.4, color: AppColors.of(context).muted)),
                      ],
                    ),
                  ),
                  const SizedBox(width: 12),
                  AdminDelta(
                    end: true,
                    added: adminInt(value['inserted'] ?? (rounds ? 0 : value['saved'])),
                    removed: adminInt(value['deleted'] ?? (rounds ? value['fetched'] : 0)),
                    updated: adminInt(value['updated'] ?? (rounds ? value['saved'] : 0)),
                  ),
                ],
              ),
            ),
        ]),
      ),
    ];
  }

  List<Widget> _vehicles() {
    final cars = _cars;
    final list = cars?.where((car) => _action == 'all' || adminScrapeAction(car, widget.log) == _action).toList() ?? const [];
    int count(String action) => cars?.where((car) => adminScrapeAction(car, widget.log) == action).length ?? 0;
    return [
      const SizedBox(height: 18),
      const AdminGroupTitle('İşlenen araçlar'),
      if (_error != null)
        AdminFailure(_error!, onRetry: _load)
      else if (cars == null)
        const AdminSkeleton(rows: 4, height: 72)
      else if (cars.isEmpty)
        const AdminPanel(child: AdminEmpty(icon: Icons.directions_car_outlined, title: 'Bu kayıtta araç listesi yok'))
      else ...[
        if (_actions.keys.where((a) => count(a) > 0).length > 1) ...[
          AdminSeg<String>(
            selected: _action,
            onChanged: (value) => setState(() {
              _action = value;
              _shown = _perPage;
            }),
            options: [
              AdminOption('all', 'Tümü', count: cars.length),
              for (final MapEntry(:key, :value) in _actions.entries)
                if (count(key) > 0) AdminOption(key, value.label, count: count(key)),
            ],
          ),
          const SizedBox(height: 12),
        ],
        AdminPanel(
          flush: true,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              AdminRows(topLine: false, [for (final car in list.take(_shown)) _car(car)]),
              if (list.length > _shown) AdminMore(onPressed: () => setState(() => _shown += _perPage), summary: '${adminNumber(_shown)} / ${adminNumber(list.length)} araç'),
            ],
          ),
        ),
      ],
    ];
  }

  Widget _car(Map<String, dynamic> car) {
    final action = _actions[adminScrapeAction(car, widget.log)] ?? _actions['inserted']!;
    final changes = [car['reason'], ...(car['changes'] as List? ?? const [])].map(adminPlain).where((s) => s.isNotEmpty).toSet().join(', ');
    final title = car['title']?.toString() ?? '';
    return AdminCarRow(
      title: title.isEmpty ? '${car['brand'] ?? ''} ${car['model'] ?? ''}' : title,
      imageUrl: car['imageUrl']?.toString(),
      meta: adminMeta([if (adminInt(car['year']) > 0) '${car['year']}', if (adminInt(car['price']) > 0) adminPrice(car['price']), adminSourceName(car['source'])]),
      onTap: (car['_id']?.toString() ?? '').isEmpty ? null : () => openAdminCar(context, car['_id'].toString()),
      below: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          AdminPill(action.one, level: action.level),
          if (changes.isNotEmpty) ...[const SizedBox(height: 4), Text(changes, style: TextStyle(fontSize: 12.5, height: 1.4, color: AppColors.of(context).muted))],
        ],
      ),
    );
  }
}
