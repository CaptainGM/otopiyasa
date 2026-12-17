import 'package:flutter/material.dart';
import 'package:otopiyasa/screens/admin/admin_business_page.dart';
import 'package:otopiyasa/screens/admin/admin_comments_page.dart';
import 'package:otopiyasa/screens/admin/admin_daily_page.dart';
import 'package:otopiyasa/screens/admin/admin_listings_page.dart';
import 'package:otopiyasa/screens/admin/admin_motor_page.dart';
import 'package:otopiyasa/screens/admin/admin_oldest_page.dart';
import 'package:otopiyasa/screens/admin/admin_rare_models_page.dart';
import 'package:otopiyasa/screens/admin/admin_reports_page.dart';
import 'package:otopiyasa/screens/admin/admin_scrape_page.dart';
import 'package:otopiyasa/screens/admin/admin_system_page.dart';
import 'package:otopiyasa/screens/admin/admin_traffic_page.dart';
import 'package:otopiyasa/screens/admin/admin_users_page.dart';
import 'package:otopiyasa/screens/admin/admin_watcher_page.dart';
import 'package:otopiyasa/screens/login_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/admin/admin_activity_chart.dart';
import 'package:otopiyasa/widgets/admin/admin_audit_list.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Yönetim panelinin giriş ekranı: yayındaki ilan sayısı ve son 14 günün hareketi, karar bekleyen işler, canlı durum satırlı
/// bölüm listesi, son işlemler. Bölümler kendi ekranında açılır; ekrandan çıkınca o bölümün yenileme sayacı da durur.
class AdminScreen extends StatefulWidget {
  const AdminScreen({super.key});

  @override
  State<AdminScreen> createState() => _AdminScreenState();
}

class _AdminScreenState extends State<AdminScreen> {
  static const _rangeDays = 14;

  final _api = ApiService();
  late final AdminPoll _poll;

  Map<String, dynamic>? _overview;
  Map<String, dynamic>? _stats;
  Map<String, dynamic>? _watcher;
  Map<String, dynamic>? _health;
  List<AdminActivityDay>? _days;
  String _day = turkeyToday();

  bool _loading = true;
  bool _allAudit = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loadAll();
    _poll = AdminPoll(this, const Duration(seconds: 25), _loadStats);
  }

  @override
  void dispose() {
    _poll.cancel();
    super.dispose();
  }

  /// Parçalar ayrı ayrı gelir, gelen hemen yerleşir; biri alınamazsa öbürleri yine görünür.
  Future<void> _loadAll() async {
    Object? overviewError;
    await Future.wait([
      _api.fetchAdminOverview().then<void>((v) => _set(() => _overview = v)).catchError((Object e) => overviewError = e),
      _loadStats(),
      _api.fetchDailySummary(range: _rangeDays).then<void>((v) => _set(() => _days = AdminActivityDay.listOf(v['days']))).catchError((_) {}),
      _api.fetchHomeWatcher().then<void>((v) => _set(() => _watcher = v)).catchError((_) {}),
      _api.fetchAdminHealth().then<void>((v) => _set(() => _health = v)).catchError((_) {}),
    ]);
    _set(() {
      _loading = false;
      _error = _overview == null && _stats == null ? adminError(overviewError ?? 'Yönetim verileri alınamadı') : null;
    });
  }

  Future<void> _loadStats() => _api.fetchDaemonStats().then<void>((v) => _set(() => _stats = v)).catchError((_) {});

  void _set(VoidCallback change) {
    if (mounted) setState(change);
  }

  Future<void> _open(Widget page) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => page));
    if (mounted) _loadAll();
  }

  int? _stat(String key) => ((_overview?['stats'] as Map?)?[key] as num?)?.toInt();
  int _pending(String key) => adminInt((_overview?['pending'] as Map?)?[key]);

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        titleSpacing: 0,
        title: const Text('Yönetim'),
        actions: [IconButton(icon: const Icon(Icons.refresh), tooltip: 'Yenile', onPressed: _loadAll), const SizedBox(width: 4)],
      ),
      body: _error != null ? _denied() : RefreshIndicator(onRefresh: _loadAll, child: _body()),
    );
  }

  Widget _denied() {
    final c = AppColors.of(context);
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          children: [
            const AdminIconTile(Icons.lock_outline, size: 60),
            const SizedBox(height: 18),
            Text('Yönetim açılamadı', style: AppText.display(size: 19)),
            const SizedBox(height: 8),
            Text(_error!, textAlign: TextAlign.center, style: TextStyle(height: 1.45, color: c.muted)),
            const SizedBox(height: 22),
            FilledButton.icon(
              onPressed: () async {
                await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const LoginScreen()));
                if (mounted) _loadAll();
              },
              icon: const Icon(Icons.login, size: 19),
              label: const Text('Yönetici olarak giriş yap'),
            ),
            const SizedBox(height: 8),
            TextButton(onPressed: _loadAll, child: const Text('Yeniden dene')),
          ],
        ),
      ),
    );
  }

  Widget _body() {
    final pending = _pendingRows();
    final audit = adminMaps(_overview?['audit']);
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: EdgeInsets.fromLTRB(16, 4, 16, 28 + MediaQuery.of(context).viewPadding.bottom),
      children: [
        _hero(),
        if (pending.isNotEmpty) AdminPanel(icon: Icons.inbox_outlined, title: 'Kararını bekleyenler', flush: true, child: AdminRows(pending)),
        ..._sections(),
        if (audit.isNotEmpty) ...[
          const SizedBox(height: 6),
          AdminPanel(
            icon: Icons.history,
            title: 'Son işlemler',
            note: 'Yöneticilerin yaptığı son değişiklikler.',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AdminAuditList(rows: _allAudit ? audit : audit.take(4).toList()),
                if (audit.length > 4) ...[
                  const SizedBox(height: 4),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton(
                      onPressed: () => setState(() => _allAudit = !_allAudit),
                      style: TextButton.styleFrom(foregroundColor: adminAccentText(context), padding: const EdgeInsets.symmetric(horizontal: 8)),
                      child: Text(_allAudit ? 'Daha az göster' : 'Hepsini göster (${audit.length})'),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
      ],
    );
  }

  // -------------------------------------------------------------------------
  // Üst kart
  // -------------------------------------------------------------------------

  Widget _hero() {
    final c = AppColors.of(context);
    final active = (_stats?['activeCount'] as num?)?.toInt() ?? _stat('active');
    final archived = (_stats?['archivedCount'] as num?)?.toInt() ?? _stat('archived');
    final days = _days;
    final day = days?.where((d) => d.date == _day).firstOrNull;

    return AdminPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 10,
            runSpacing: 8,
            children: [Text('Yayındaki ilan', style: TextStyle(fontSize: 14, color: c.muted)), _healthPill()],
          ),
          const SizedBox(height: 6),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(active == null ? '—' : adminNumber(active), style: AppText.num(size: 40, weight: FontWeight.w600).copyWith(letterSpacing: -1.4, height: 1.1)),
          ),
          const SizedBox(height: 12),
          Container(height: 1, color: c.border),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(adminDayLabel(_day), style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
                    const SizedBox(height: 2),
                    if (day == null) Text(days == null && _loading ? 'Yükleniyor…' : 'Kayıt yok', style: TextStyle(fontSize: 13, color: c.muted)) else AdminDelta(added: day.added, removed: day.removed, updated: day.updated, size: 13.5),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              AdminAction('Ayrıntı', icon: Icons.chevron_right, iconAtEnd: true, onPressed: () => _open(AdminDailyPage(initialDay: _day))),
            ],
          ),
          const SizedBox(height: 14),
          if (days == null)
            AdminSkeleton(rows: 1, height: _loading ? 154 : 60)
          else
            AdminActivityChart(days: days, selected: _day, onSelect: (day) => setState(() => _day = day)),
          const SizedBox(height: 8),
          const AdminActivityLegend(),
          const SizedBox(height: 14),
          Container(height: 1, color: c.border),
          const SizedBox(height: 14),
          AdminFigures(columns: 3, [
            AdminFigure('Piyasa arşivi', archived == null ? null : adminNumber(archived)),
            AdminFigure('Üye', _stat('users') == null ? null : adminNumber(_stat('users')!)),
            AdminFigure('Kontrol edilmemiş', _stat('unverified') == null ? null : adminNumber(_stat('unverified')!)),
          ]),
        ],
      ),
    );
  }

  Widget _healthPill() {
    final issues = _health == null ? null : adminMaps(_health!['issues']).length;
    final pill = issues == null
        ? AdminPill(_loading ? 'Denetleniyor' : 'Durum bilinmiyor', dot: true)
        : issues == 0
            ? const AdminPill('Sistem sağlıklı', level: AdminLevel.ok, dot: true)
            : AdminPill('$issues sorun var', level: AdminLevel.bad, dot: true);
    return Semantics(
      button: true,
      child: InkWell(borderRadius: BorderRadius.circular(99), onTap: () => _open(const AdminSystemPage()), child: pill),
    );
  }

  // -------------------------------------------------------------------------
  // Karar bekleyenler
  // -------------------------------------------------------------------------

  List<Widget> _pendingRows() {
    Widget row(int count, String text, Widget page) => AdminRow(
          chevron: true,
          onTap: () => _open(page),
          child: Row(
            children: [
              AdminCountBadge(count),
              const SizedBox(width: 12),
              Expanded(child: Text(text, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w500, height: 1.3))),
            ],
          ),
        );
    return [
      if (_pending('listings') > 0) row(_pending('listings'), 'üye ilanı onay bekliyor', const AdminListingsPage(initialFilter: 'pending')),
      if (_pending('reports') > 0) row(_pending('reports'), 'açık şikayet', const AdminReportsPage()),
      if (_pending('requests') > 0) row(_pending('requests'), 'açık talep', const AdminReportsPage(initialView: AdminReportsView.requests)),
      if (_pending('business') > 0) row(_pending('business'), 'işletme başvurusu', const AdminBusinessPage()),
    ];
  }

  // -------------------------------------------------------------------------
  // Bölümler
  // -------------------------------------------------------------------------

  List<Widget> _sections() {
    final daemon = _stats?['daemon'] as Map<String, dynamic>?;
    final motor = AdminMotorState.of(daemon);
    final cycle = adminInt(daemon?['cycle']);

    final watcher = _watcher?['watcher'] as Map<String, dynamic>?;
    final watcherState = watcher?['state']?.toString();
    final beat = DateTime.tryParse(watcher?['lastHeartbeat']?.toString() ?? '');
    final checked = adminInt((_watcher?['today'] as Map?)?['checked']);

    final issues = _health == null ? null : adminMaps(_health!['issues']).length;
    final users = _stat('users');
    final comments = _stat('comments');
    final subscriptions = _stat('subscriptions');
    final openRecords = _pending('reports') + _pending('requests');

    return [
      _group('Veri toplama', [
        _section(
          Icons.dns_outlined,
          'Sunucu motoru',
          daemon == null ? '7/24 çalışan motor' : [motor.label, if (motor.online && cycle > 0) 'tur ${adminNumber(cycle)}'].join(', '),
          () => const AdminMotorPage(),
          level: daemon == null ? null : motor.level,
        ),
        _section(
          Icons.home_outlined,
          'Bekçi',
          watcher == null
              ? 'Evdeki bilgisayar'
              : watcherState == 'offline'
                  ? (beat == null ? 'Kapalı' : 'Kapalı, son sinyal ${relativeTimeTr(beat)}')
                  : '${adminPlain(watcher['label'])}, bugün ${adminNumber(checked)} kontrol',
          () => const AdminWatcherPage(),
          level: watcher == null ? null : adminWatcherLevel(watcherState),
        ),
        _section(Icons.radar, 'Elle tarama', 'Bir kaynağı hemen tara, kayıtlara bak', () => const AdminScrapePage()),
        _section(Icons.schedule, 'Eski ilanlar', 'En uzun süredir bakılmayanlar', () => const AdminOldestPage()),
        _section(Icons.layers_outlined, 'Eksik modeller', 'Kaynakta olup sitede az görünenler', () => const AdminRareModelsPage()),
      ]),
      _group('İçerik', [
        _section(Icons.directions_car_outlined, 'İlanlar', 'Son güncellenenler ve üye ilanları', () => const AdminListingsPage(), count: _pending('listings')),
        _section(
          Icons.people_outline,
          'Kullanıcılar',
          users == null ? 'Üyeler' : '${adminNumber(users)} üye${subscriptions == null ? '' : ', ${adminNumber(subscriptions)} abonelik'}',
          () => const AdminUsersPage(),
        ),
        _section(Icons.chat_bubble_outline, 'Yorumlar', comments == null ? 'İlan yorumları' : '${adminNumber(comments)} yorum', () => const AdminCommentsPage()),
        _section(Icons.flag_outlined, 'Şikayet ve talepler', openRecords == 0 ? 'Açık kayıt yok' : 'Kararını bekliyor', () => const AdminReportsPage(), count: openRecords),
        _section(
          Icons.storefront_outlined,
          'İşletme başvuruları',
          _pending('business') == 0 ? 'Bekleyen başvuru yok' : 'Kararını bekliyor',
          () => const AdminBusinessPage(),
          count: _pending('business'),
        ),
      ]),
      _group('İzleme', [
        _section(Icons.public, 'Trafik', 'Kim, nereden, hangi sayfaya bakıyor', () => const AdminTrafficPage()),
        _section(Icons.calendar_today_outlined, 'Günlük özet', 'Gün gün ve kaynak kaynak ne değişti', () => const AdminDailyPage()),
        _section(
          Icons.monitor_heart_outlined,
          'Sistem durumu',
          issues == null ? 'Sağlık denetimi ve site özellikleri' : issues == 0 ? 'Sorun yok' : '$issues sorun var',
          () => const AdminSystemPage(),
          level: issues == null ? null : issues == 0 ? AdminLevel.ok : AdminLevel.bad,
        ),
      ]),
    ];
  }

  Widget _group(String title, List<Widget> rows) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [AdminGroupTitle(title), AdminPanel(flush: true, child: AdminRows(rows, topLine: false))],
      );

  Widget _section(IconData icon, String title, String live, Widget Function() page, {AdminLevel? level, int count = 0}) {
    final c = AppColors.of(context);
    return AdminRow(
      chevron: true,
      onTap: () => _open(page()),
      child: Row(
        children: [
          AdminIconTile(icon),
          const SizedBox(width: 13),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, height: 1.25)),
                const SizedBox(height: 2),
                Text(live, style: TextStyle(fontSize: 12.5, height: 1.3, color: c.muted)),
              ],
            ),
          ),
          if (level != null) ...[const SizedBox(width: 8), AdminDot(AdminTone.of(context).level(level), size: 9)],
          if (count > 0) ...[const SizedBox(width: 8), AdminCountBadge(count)],
        ],
      ),
    );
  }
}
