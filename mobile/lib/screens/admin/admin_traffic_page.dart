import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

bool _isBot(Map v) => v['isBot'] == true || v['device'] == 'bot';

String _pageName(Object? path) => path == null || path == '/' || path == '' ? 'Ana sayfa' : path.toString();

String _place(Map v) => [v['countryName'] ?? v['country'], v['city']].map((s) => s?.toString() ?? '').where((s) => s.isNotEmpty).join(', ');

String _device(Map v) {
  final name = switch (v['device']) { 'desktop' => 'Bilgisayar', 'mobile' => 'Telefon', 'tablet' => 'Tablet', 'bot' => 'Bot', _ => 'Diğer' };
  return [name, v['browser'], v['os']].map((s) => s?.toString() ?? '').where((s) => s.isNotEmpty).join(', ');
}

String _who(Map v) {
  String first(String a, String b, String fallback) => [v[a], v[b]].map((s) => s?.toString() ?? '').firstWhere((s) => s.isNotEmpty, orElse: () => fallback);
  if (_isBot(v)) return first('botName', 'botName', 'Bot');
  return v['isRegistered'] == true ? first('userName', 'userEmail', 'Üye') : 'Misafir';
}

int _percent(int part, int total) => total > 0 ? (part / total * 100).round() : 0;

/// Site trafiği (web panelindeki VisitorTrafficPanel): toplamlar, ülkeler, sayfalar ve son ziyaretler; satıra dokununca o
/// adresin bütün gezintisi açılır.
class AdminTrafficPage extends StatefulWidget {
  const AdminTrafficPage({super.key});

  @override
  State<AdminTrafficPage> createState() => _AdminTrafficPageState();
}

class _AdminTrafficPageState extends State<AdminTrafficPage> {
  static const _perPage = 20;

  final _api = ApiService();
  late final AdminPoll _poll;
  Map<String, dynamic>? _data;
  String? _error;
  String _range = '24h';
  String _whoFilter = 'all';
  String _query = '';
  int _shown = _perPage;
  bool _allCountries = false;
  bool _allPages = false;

  @override
  void initState() {
    super.initState();
    _load();
    _poll = AdminPoll(this, const Duration(seconds: 20), () => _load(silent: true));
  }

  @override
  void dispose() {
    _poll.cancel();
    super.dispose();
  }

  Future<void> _load({bool silent = false}) async {
    final range = _range;
    try {
      final data = await _api.fetchTrafficStats(range: range);
      if (!mounted || range != _range) return;
      setState(() {
        _data = data;
        _error = null;
      });
    } catch (e) {
      // Sessiz yenilemede kısa kesinti ekranı bozmaz; bir sonraki turda yeniden denenir.
      if (mounted && range == _range && !(silent && _data != null)) setState(() => _error = adminError(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    return AdminPage(
      title: 'Trafik',
      note: 'Sayfa istekleri, nereden geldikleri ve son ziyaretler. 20 saniyede bir yenilenir.',
      onRefresh: _load,
      children: [
        AdminSeg<String>(
          selected: _range,
          onChanged: (value) {
            setState(() {
              _range = value;
              _data = null;
            });
            _load();
          },
          options: const [AdminOption('24h', '24 saat'), AdminOption('7d', '7 gün'), AdminOption('30d', '30 gün')],
        ),
        const SizedBox(height: 14),
        if (_error != null) ...[AdminFailure(_error!, onRetry: _load), const SizedBox(height: 14)],
        if (data == null && _error == null) const AdminSkeleton(rows: 5, height: 96),
        if (data != null) ...[_totals(data), _countries(data), _pages(data), _visits(data)],
      ],
    );
  }

  Widget _totals(Map<String, dynamic> data) {
    final people = data['userBreakdown'] as Map? ?? const {};
    final devices = data['deviceMap'] as Map? ?? const {};
    final (members, guests) = (adminInt(people['registered']), adminInt(people['guest']));
    final deviceTotal = ['mobile', 'desktop', 'tablet', 'bot'].fold<int>(0, (n, key) => n + adminInt(devices[key]));
    int share(String key) => _percent(adminInt(devices[key]), deviceTotal);
    return AdminPanel(
      icon: Icons.trending_up,
      title: 'Toplam',
      badge: AdminPill('${adminNumber(adminInt(data['onlineCount']))} kişi sitede', level: AdminLevel.ok, dot: true),
      child: AdminFigures([
        AdminFigure('Sayfa isteği', adminNumber(adminInt(data['totalVisits']))),
        AdminFigure('Tekil ziyaretçi', adminNumber(adminInt(data['uniqueIps'])), note: '${adminNumber(adminInt(data['countryCount']))} ülkeden'),
        AdminFigure('Üye istekleri', adminNumber(members), note: adminMeta(['misafir ${adminNumber(guests)}', 'bot ${adminNumber(adminInt(people['bot']))}'], separator: ', ')),
        AdminFigure('Telefondan giren', deviceTotal == 0 ? null : '%${share('mobile')}', note: deviceTotal == 0 ? null : adminMeta(['bilgisayar %${share('desktop')}', 'tablet %${share('tablet')}'], separator: ', ')),
      ]),
    );
  }

  Widget _countries(Map<String, dynamic> data) {
    final rows = adminMaps(data['countries']);
    return _shares(
      icon: Icons.public,
      title: 'Ülkeler',
      rows: rows,
      all: _allCountries,
      onToggle: () => setState(() => _allCountries = !_allCountries),
      build: (row) => AdminShareRow(
        label: [row['flag'], row['countryName'] ?? row['country']].map((s) => s?.toString() ?? '').where((s) => s.isNotEmpty).join('  '),
        value: adminNumber(adminInt(row['count'])),
        note: '%${adminInt(row['percentage'])}, ${adminNumber(adminInt(row['uniqueIps']))} kişi',
        share: adminInt(row['percentage']) / 100,
      ),
    );
  }

  Widget _pages(Map<String, dynamic> data) {
    final rows = adminMaps(data['topPages']);
    final most = rows.fold<int>(1, (n, row) => adminInt(row['count']) > n ? adminInt(row['count']) : n);
    return _shares(
      icon: Icons.description_outlined,
      title: 'En çok bakılan sayfalar',
      rows: rows,
      all: _allPages,
      onToggle: () => setState(() => _allPages = !_allPages),
      build: (row) => AdminShareRow(label: _pageName(row['path']), value: adminNumber(adminInt(row['count'])), share: adminInt(row['count']) / most),
    );
  }

  /// İlk altı satır, gerisi istenirse.
  Widget _shares({
    required IconData icon,
    required String title,
    required List<Map<String, dynamic>> rows,
    required bool all,
    required VoidCallback onToggle,
    required Widget Function(Map<String, dynamic> row) build,
  }) =>
      AdminPanel(
        icon: icon,
        title: title,
        child: rows.isEmpty
            ? AdminEmpty(icon: icon, title: 'Bu dönemde ziyaret yok')
            : Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (final row in all ? rows : rows.take(6)) build(row),
                  if (rows.length > 6)
                    Align(
                      alignment: Alignment.centerLeft,
                      child: TextButton(
                        onPressed: onToggle,
                        style: TextButton.styleFrom(foregroundColor: adminAccentText(context), padding: const EdgeInsets.symmetric(horizontal: 8)),
                        child: Text(all ? 'Daha az göster' : 'Hepsini göster (${rows.length})'),
                      ),
                    ),
                ],
              ),
      );

  Widget _visits(Map<String, dynamic> data) {
    final recent = adminMaps(data['recentVisitors']);
    bool matches(Map v, String who) => switch (who) {
          'users' => v['isRegistered'] == true,
          'guests' => v['isRegistered'] != true && !_isBot(v),
          'foreign' => v['country'] != 'TR',
          'bots' => _isBot(v),
          _ => true,
        };
    final query = _query.toLowerCase();
    final list = recent
        .where((v) => matches(v, _whoFilter))
        .where((v) =>
            query.isEmpty ||
            ['ip', 'countryName', 'country', 'city', 'path', 'browser', 'os', 'userEmail', 'userName', 'botName'].any((key) => (v[key]?.toString() ?? '').toLowerCase().contains(query)))
        .toList();
    const filters = [('all', 'Tümü'), ('users', 'Üyeler'), ('guests', 'Misafirler'), ('foreign', 'Yurt dışı'), ('bots', 'Botlar')];
    return AdminPanel(
      icon: Icons.visibility_outlined,
      title: 'Son ziyaretler',
      note: 'Siteye gelen son ${adminNumber(recent.length)} istek. Dokununca o adresin bütün gezintisi açılır.',
      flush: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AdminSearch(
                  hint: 'Adres, ülke, sayfa, üye ara',
                  delay: const Duration(milliseconds: 150),
                  onSearch: (value) => setState(() {
                    _query = value;
                    _shown = _perPage;
                  }),
                ),
                const SizedBox(height: 10),
                AdminSeg<String>(
                  selected: _whoFilter,
                  onChanged: (value) => setState(() {
                    _whoFilter = value;
                    _shown = _perPage;
                  }),
                  options: [for (final (value, label) in filters) AdminOption(value, label, count: recent.where((v) => matches(v, value)).length)],
                ),
              ],
            ),
          ),
          if (list.isEmpty)
            AdminEmpty(icon: Icons.visibility_outlined, title: query.isNotEmpty || _whoFilter != 'all' ? 'Süzgece uyan ziyaret yok' : 'Henüz ziyaret yok')
          else ...[
            AdminRows([for (final v in list.take(_shown)) _visit(v)]),
            if (list.length > _shown) AdminMore(onPressed: () => setState(() => _shown += _perPage), summary: '${adminNumber(_shown)} / ${adminNumber(list.length)} ziyaret'),
          ],
        ],
      ),
    );
  }

  Widget _visit(Map<String, dynamic> v) {
    final c = AppColors.of(context);
    final at = DateTime.tryParse(v['createdAt']?.toString() ?? '');
    final small = TextStyle(fontSize: 12.5, height: 1.4, color: c.muted);
    final ip = v['ip']?.toString() ?? '';
    return AdminRow(
      onTap: ip.isEmpty ? null : () => showModalBottomSheet<void>(context: context, isScrollControlled: true, useSafeArea: true, builder: (_) => _IpDetail(ip)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: Text(_pageName(v['path']), style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, height: 1.35))),
              const SizedBox(width: 12),
              if (at != null) Text(relativeTimeTr(at), style: small),
            ],
          ),
          const SizedBox(height: 5),
          Wrap(
            spacing: 8,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              if (v['isRegistered'] == true || _isBot(v)) AdminPill(_who(v), level: _isBot(v) ? AdminLevel.mute : AdminLevel.ok) else Text('Misafir', style: small),
              Text([v['flag']?.toString() ?? '', _place(v)].where((s) => s.isNotEmpty).join('  '), style: small),
            ],
          ),
          const SizedBox(height: 3),
          Text(adminMeta([_device(v), ip]), style: small),
        ],
      ),
    );
  }
}

/// Bir adresin sitedeki bütün adımları, en yenisi üstte.
class _IpDetail extends StatefulWidget {
  const _IpDetail(this.ip);

  final String ip;

  @override
  State<_IpDetail> createState() => _IpDetailState();
}

class _IpDetailState extends State<_IpDetail> {
  Map<String, dynamic>? _data;
  String? _error;
  bool _copied = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final data = await ApiService().fetchIpDetail(widget.ip);
      if (mounted) setState(() => _data = data);
    } catch (e) {
      if (mounted) setState(() => _error = adminError(e));
    }
  }

  Future<void> _copy() async {
    await Clipboard.setData(ClipboardData(text: widget.ip));
    if (mounted) setState(() => _copied = true);
  }

  @override
  Widget build(BuildContext context) {
    final steps = adminMaps(_data?['visits']);
    final last = steps.firstOrNull;
    return AdminSheet(
      title: widget.ip,
      note: 'Bu adresin sitedeki gezintisi, en yenisi üstte.',
      children: (context) => [
        Align(alignment: Alignment.centerLeft, child: AdminAction(_copied ? 'Kopyalandı' : 'Adresi kopyala', icon: _copied ? Icons.check : Icons.copy, onPressed: _copy)),
        const SizedBox(height: 16),
        if (_error != null)
          AdminFailure(_error!, onRetry: _load)
        else if (_data == null)
          const AdminSkeleton(rows: 6)
        else if (last == null)
          const AdminEmpty(icon: Icons.visibility_outlined, title: 'Bu adrese ait kayıt bulunamadı')
        else ...[
          AdminFigures([
            AdminFigure('Sayfa', adminNumber(adminInt(_data?['totalActions']))),
            AdminFigure('Kim', _who(last), text: true),
            AdminFigure('Nereden', _place(last), text: true),
            AdminFigure('Cihaz', _device(last), text: true),
          ]),
          const SizedBox(height: 20),
          for (var i = 0; i < steps.length; i++) _step(steps[i], first: i == 0, last: i == steps.length - 1),
        ],
      ],
    );
  }

  /// Zaman çizgisindeki bir adım.
  Widget _step(Map<String, dynamic> step, {required bool first, required bool last}) {
    final c = AppColors.of(context);
    final at = DateTime.tryParse(step['createdAt']?.toString() ?? '');
    final referrer = step['referrer']?.toString() ?? '';
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            width: 12,
            child: Column(
              children: [
                const SizedBox(height: 5),
                AdminDot(first ? AppTheme.accent : c.faint, size: 10),
                if (!last) Expanded(child: Container(width: 1, margin: const EdgeInsets.only(top: 4), color: c.borderStrong)),
              ],
            ),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(bottom: 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(_pageName(step['path']), style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, height: 1.35)),
                  const SizedBox(height: 2),
                  Text([if (at != null) relativeTimeTr(at), if (referrer.isNotEmpty) 'geldiği yer: $referrer'].join(', '), style: TextStyle(fontSize: 12.5, height: 1.4, color: c.muted)),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
