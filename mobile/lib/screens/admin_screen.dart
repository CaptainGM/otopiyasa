import 'dart:async';

import 'package:flutter/material.dart';
import 'package:otopiyasa/screens/login_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/admin/admin_hourly_report.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';
import 'package:otopiyasa/widgets/admin/admin_overview_tab.dart';
import 'package:otopiyasa/widgets/admin/admin_requests_section.dart';
import 'package:otopiyasa/widgets/admin_motor_controls.dart';
import 'package:otopiyasa/widgets/admin_traffic_tab.dart';
import 'package:otopiyasa/widgets/admin_users_tab.dart';
import 'package:otopiyasa/widgets/home_watcher_card.dart';
import 'package:otopiyasa/widgets/sheet_insets.dart';

/// Kaynak kodlarının ekranda görünen adları (web paneliyle aynı).
const _sourceNames = <String, String>{
  'arabam': 'Arabam',
  'vavacars': 'VavaCars',
  'carvak': 'Carvak',
  'otoplus': 'Otoplus',
  'otomerkezi': 'Otomerkezi',
  'ikinciyeni': 'İkinciyeni',
  'otokoc': 'Otokoç',
  'dod': 'DOD',
  'arabam-sitemap': 'Arabam sitemap',
};

/// Elle tetiklenebilen kurumsal kaynaklar (Arabam yalnız Türkiye IP'sinden erişildiği için burada yok; onu evdeki
/// bilgisayarda scrape.bat ya da bekçi yürütür).
const _manualSources = <(String, String)>[
  ('otokoc', 'Otokoç 2. El'),
  ('dod', 'DOD'),
  ('ikinciyeni', 'İkinciyeni'),
  ('vavacars', 'VavaCars'),
  ('otoplus', 'Otoplus'),
  ('otomerkezi', 'Otomerkezi'),
  ('carvak', 'Carvak'),
];

int _n(dynamic v) => (v as num?)?.toInt() ?? 0;

/// Yönetim paneli. Sekmeler web panelindekilerle aynı içerikleri taşır: Genel (günlük özet, sayaçlar, sağlık, site
/// özellikleri), Motor (7/24 sunucu motoru ve saat saat rapor), Bekçi, Manuel tarama, Trafik, Kullanıcılar,
/// Şikayetler (+ talepler) ve İşletme başvuruları. Tarih süzgeçleri web panelindeki gibidir: Bugün · Dün · Gün seç · Tümü.
class AdminScreen extends StatefulWidget {
  const AdminScreen({super.key});

  @override
  State<AdminScreen> createState() => _AdminScreenState();
}

class _AdminScreenState extends State<AdminScreen> with SingleTickerProviderStateMixin {
  final _api = ApiService();
  late final TabController _tabController = TabController(length: 8, vsync: this);

  /// Aşağı çekme ve yenile düğmesinde artar: günlük özet, sağlık ve talep kartları kendini yeniden yükler.
  final _refreshTick = ValueNotifier<int>(0);

  Timer? _autoRefreshTimer;
  bool _loading = true;
  String? _error;

  Map<String, dynamic>? _statsData;
  List<Map<String, dynamic>> _reports = [];
  List<Map<String, dynamic>> _business = [];
  List<Map<String, dynamic>> _manualLogs = [];
  int? _openRequests;

  /// Denetim kayıtları 5'er gösterilir; 30 kaydın hepsini birden çizmek paneli kasıyordu.
  static const _logPageSize = 5;
  int _logsShown = _logPageSize;

  /// Denetim kayıtlarının günü (GG.AA.YYYY); null → tümü (web panelindeki gibi varsayılan).
  String? _manualDay;

  // Elle tarama parametreleri
  String _selectedSource = 'all';
  int _scrapeLimit = 50;
  bool _isScraping = false;
  String? _scrapeResult;

  @override
  void initState() {
    super.initState();
    _loadAllData();
    // 25 saniyede bir motor durumu yenilenir; uygulama arka plandayken istek atılmaz (sunucu çağrı sınırı).
    _autoRefreshTimer = Timer.periodic(const Duration(seconds: 25), (_) {
      if (mounted && WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) _refreshStatsOnly();
    });
  }

  @override
  void dispose() {
    _autoRefreshTimer?.cancel();
    _tabController.dispose();
    _refreshTick.dispose();
    super.dispose();
  }

  Future<void> _loadAllData() async {
    if (_statsData != null) _refreshTick.value++;
    await Future.wait([
      _refreshStatsOnly(),
      _loadReports(),
      _loadBusiness(),
      _loadManualLogs(),
      _loadRequestsCount(),
    ]);
    if (mounted) setState(() => _loading = false);
  }

  /// Açık ve incelemedeki talep sayısı (Şikayetler sekmesinin rozeti ve Genel'deki sayaç için).
  Future<void> _loadRequestsCount() async {
    try {
      final items = await _api.fetchAdminRequests();
      if (mounted) setState(() => _openRequests = items.length);
    } catch (_) {}
  }

  Future<void> _loadManualLogs() async {
    try {
      final items = await _api.fetchManualScrapes();
      if (mounted) setState(() => _manualLogs = items);
    } catch (_) {}
  }

  Future<void> _refreshStatsOnly() async {
    try {
      final data = await _api.fetchDaemonStats();
      if (mounted) {
        setState(() {
          _statsData = data;
          _error = null;
        });
      }
    } catch (e) {
      if (mounted && _statsData == null) {
        setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
      }
    }
  }

  Future<void> _loadReports() async {
    try {
      final items = await _api.fetchAdminReports();
      if (mounted) setState(() => _reports = items);
    } catch (_) {}
  }

  Future<void> _loadBusiness() async {
    try {
      final items = await _api.fetchPendingBusiness();
      if (mounted) setState(() => _business = items);
    } catch (_) {}
  }

  void _snack(String text) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));

  Future<void> _handleResolveReport(String id, String status) async {
    try {
      await _api.resolveReport(id, status);
      if (!mounted) return;
      _snack(status == 'reviewed' ? 'Şikayet incelendi olarak kapatıldı.' : 'Şikayet reddedildi.');
      _loadReports();
    } catch (e) {
      if (mounted) _snack('Hata: ${e.toString().replaceFirst('Exception: ', '')}');
    }
  }

  Future<void> _handleReviewBusiness(String userId, bool approve) async {
    try {
      await _api.reviewBusiness(userId, approve: approve);
      if (!mounted) return;
      _snack(approve ? 'İşletme onaylandı.' : 'İşletme reddedildi.');
      _loadBusiness();
    } catch (e) {
      if (mounted) _snack('Hata: ${e.toString().replaceFirst('Exception: ', '')}');
    }
  }

  Future<void> _triggerManualScrape({String? source, int? limit}) async {
    setState(() {
      _isScraping = true;
      _scrapeResult = null;
    });
    try {
      final res = await _api.triggerScrape(
        source: source ?? (_selectedSource == 'all' ? null : _selectedSource),
        limit: limit ?? _scrapeLimit,
      );
      if (mounted) {
        setState(() {
          _isScraping = false;
          _scrapeResult =
              'Tarama tamamlandı: ${res['message'] ?? 'İşlem bitti.'} (Yeni: +${res['inserted'] ?? 0}, Güncellenen: ${res['updated'] ?? 0})';
        });
        _refreshStatsOnly();
        _loadManualLogs();
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _isScraping = false;
          _scrapeResult = 'Hata: ${e.toString().replaceFirst('Exception: ', '')}';
        });
      }
    }
  }

  /// Listenin alt boşluğu: sistem gezinme çubuğunun üstünde kalsın (ListView'e elle padding verilince Flutter
  /// sistem boşluğunu eklemiyor; eskiden son öğeler çubuğun altında kalıyordu).
  double get _bottomInset => MediaQuery.of(context).viewPadding.bottom;

  EdgeInsets get _listPadding => EdgeInsets.fromLTRB(16, 16, 16, 24 + _bottomInset);

  /// online | idle → canlı, stopped → durdu, offline → motordan sinyal gelmiyor.
  ({String label, String line, Color color}) _daemonBadge(Map<String, dynamic>? daemon) {
    final tone = AdminTone.of(context);
    final status = daemon?['status']?.toString();
    if (daemon?['isOnline'] == true) return (label: 'CANLI', line: 'Motor canlı', color: tone.plus);
    if (status == 'stopped') return (label: 'DURDU', line: 'Motor durduruldu', color: tone.minus);
    return (label: 'SİNYAL YOK', line: 'Motordan sinyal gelmiyor', color: tone.updated);
  }

  @override
  Widget build(BuildContext context) {
    final daemon = _statsData?['daemon'] as Map<String, dynamic>?;
    final badge = _daemonBadge(daemon);
    final openComplaints = _reports.length + (_openRequests ?? 0);

    return Scaffold(
      appBar: AppBar(
        titleSpacing: 0,
        // İki satır: dar ekranda (320 dp) başlık ile durum rozeti yan yana sığmayıp "Yönetim Pa…" diye kesiliyordu.
        title: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('Yönetim Paneli'),
            const SizedBox(height: 3),
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(width: 7, height: 7, decoration: BoxDecoration(color: badge.color, shape: BoxShape.circle)),
                const SizedBox(width: 6),
                Text(badge.line, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: badge.color, letterSpacing: 0)),
              ],
            ),
          ],
        ),
        actions: [
          IconButton(icon: const Icon(Icons.refresh), tooltip: 'Yenile', onPressed: _loadAllData),
        ],
        bottom: TabBar(
          controller: _tabController,
          isScrollable: true,
          tabAlignment: TabAlignment.start,
          tabs: [
            const Tab(icon: Icon(Icons.dashboard_outlined, size: 20), text: 'Genel'),
            const Tab(icon: Icon(Icons.speed, size: 20), text: 'Motor'),
            const Tab(icon: Icon(Icons.home_work_outlined, size: 20), text: 'Bekçi'),
            const Tab(icon: Icon(Icons.tune, size: 20), text: 'Manuel'),
            const Tab(icon: Icon(Icons.public, size: 20), text: 'Trafik'),
            const Tab(icon: Icon(Icons.people_outline, size: 20), text: 'Kullanıcılar'),
            Tab(icon: const Icon(Icons.report_problem_outlined, size: 20), text: 'Şikayetler ($openComplaints)'),
            Tab(icon: const Icon(Icons.storefront_outlined, size: 20), text: 'İşletmeler (${_business.length})'),
          ],
        ),
      ),
      body: _loading && _statsData == null
          ? const Center(child: CircularProgressIndicator())
          : _error != null && _statsData == null
              ? _buildErrorView()
              : TabBarView(
                  controller: _tabController,
                  children: [
                    AdminOverviewTab(
                      stats: _statsData,
                      openReports: _reports.length,
                      openRequests: _openRequests,
                      refresh: _refreshTick,
                      onRefresh: _loadAllData,
                      onOpenTab: (index) => _tabController.animateTo(index),
                      bottomPadding: _bottomInset,
                    ),
                    _buildDaemonTab(),
                    _buildWatcherTab(),
                    _buildControlsTab(),
                    const AdminTrafficTab(),
                    const AdminUsersTab(),
                    _buildReportsTab(),
                    _buildBusinessTab(),
                  ],
                ),
    );
  }

  Widget _buildErrorView() {
    final c = AppColors.of(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(Icons.lock_outline, size: 54, color: adminAccentText(context)),
            const SizedBox(height: 16),
            Text('Yönetici yetkisi gerekli', style: AppText.display(size: 18, weight: FontWeight.w700)),
            const SizedBox(height: 8),
            Text(
              _error ?? 'Bu panel yalnızca yöneticiler tarafından görüntülenebilir.',
              textAlign: TextAlign.center,
              style: TextStyle(color: c.muted),
            ),
            const SizedBox(height: 24),
            FilledButton.icon(
              onPressed: () async {
                await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const LoginScreen()));
                _loadAllData();
              },
              icon: const Icon(Icons.login),
              label: const Text('Yönetici olarak giriş yap'),
            ),
          ],
        ),
      ),
    );
  }

  /// Evdeki bilgisayarda çalışan Arabam bekçisi.
  Widget _buildWatcherTab() {
    return RefreshIndicator(
      onRefresh: _loadAllData,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: _listPadding,
        children: const [HomeWatcherCard()],
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // MOTOR (7/24 SUNUCU MOTORU)
  // ---------------------------------------------------------------------------
  Widget _buildDaemonTab() {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    final daemon = _statsData?['daemon'] as Map<String, dynamic>? ?? {};
    final today = _statsData?['today'] as Map<String, dynamic>? ?? {};
    final hourly = (_statsData?['hourly'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();
    final syncStates = (_statsData?['syncStates'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();
    // Sayılamayan değer uydurma sayı yerine "—" gösterilir.
    final activeCount = (_statsData?['activeCount'] as num?)?.toInt();
    final archivedCount = (_statsData?['archivedCount'] as num?)?.toInt();

    final badge = _daemonBadge(daemon);
    final isOnline = daemon['isOnline'] == true;
    final currentPhase = daemon['currentPhase']?.toString() ?? '';
    final host = daemon['host']?.toString() ?? 'bilinmiyor';
    final cycle = _n(daemon['cycle']);
    final memoryMb = (daemon['memoryMb'] as num?)?.toInt();
    final uptimeSec = _n(daemon['uptimeSeconds']);
    final lastHeartbeat = DateTime.tryParse(daemon['lastHeartbeat']?.toString() ?? '');
    // Motor süreci her turdan sonra kendini yeniler; bu yüzden süre kısa olur. "Çalışma 0 dk" motor durmuş gibi
    // okunduğundan etiket "Süreç" ve bir dakikanın altı saniyeyle gösterilir.
    final uptimeStr = !isOnline ? '—' : (uptimeSec < 60 ? '$uptimeSec sn' : adminDuration(uptimeSec));

    Widget metric(IconData icon, String label, String value) => Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
          decoration: BoxDecoration(
            color: Theme.of(context).scaffoldBackgroundColor.withValues(alpha: 0.55),
            borderRadius: BorderRadius.circular(10),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 15, color: c.muted),
              const SizedBox(width: 6),
              Text('$label ', style: TextStyle(fontSize: 12, color: c.muted)),
              Text(value, style: AppText.num(size: 13, weight: FontWeight.w700)),
            ],
          ),
        );

    return RefreshIndicator(
      onRefresh: _loadAllData,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: _listPadding,
        children: [
          // CANLI DURUM
          Container(
            margin: const EdgeInsets.only(bottom: 14),
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: badge.color.withValues(alpha: 0.08),
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: badge.color.withValues(alpha: 0.35)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(isOnline ? Icons.cloud_done_outlined : Icons.cloud_off_outlined, color: badge.color, size: 20),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        isOnline
                            ? 'Motor çalışıyor'
                            : badge.label == 'DURDU'
                                ? 'Motor durduruldu'
                                : 'Motordan sinyal gelmiyor',
                        style: TextStyle(fontSize: 15, fontWeight: FontWeight.w800, color: badge.color),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Text(host, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700)),
                if (lastHeartbeat != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Text('Son sinyal: ${relativeTimeTr(lastHeartbeat)}', style: TextStyle(fontSize: 12, color: c.muted)),
                  ),
                const SizedBox(height: 10),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: Theme.of(context).scaffoldBackgroundColor.withValues(alpha: 0.7),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(Icons.terminal, size: 16, color: adminAccentText(context)),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          currentPhase.isEmpty ? '—' : currentPhase,
                          style: AppText.num(size: 12.5, color: adminAccentText(context)),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    metric(Icons.repeat, 'Tur', cycle > 0 ? '#$cycle' : '—'),
                    metric(Icons.timer_outlined, 'Süreç', uptimeStr),
                    metric(Icons.memory, 'RAM', memoryMb != null ? '$memoryMb MB' : '—'),
                  ],
                ),
              ],
            ),
          ),

          // MOTOR KONTROLÜ: başlat / durdur / yeniden başlat ve çalışma modu (web paneliyle aynı)
          Padding(
            padding: const EdgeInsets.only(bottom: 14),
            child: AdminMotorControls(daemon: daemon, onChanged: _refreshStatsOnly),
          ),

          // BUGÜN
          AdminPanel(
            icon: Icons.today_outlined,
            title: 'Otonom motor bugün ne yaptı?',
            subtitle: 'Yalnız sunucudaki 7/24 motorun işi (bekçi ve elle taramalar Genel sekmesindeki günlük özette). '
                '"Taranan" aynı ilanların her turda yeniden sayılmasıdır; asıl iş kaynak tablosunda.',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AdminStatGrid(tiles: [
                  AdminStatTile(label: 'Taranan (tekrar dahil)', value: adminNumber(_n(today['scanned']))),
                  AdminStatTile(label: 'Yeni eklenen', value: '+${adminNumber(_n(today['inserted']))}', color: tone.plus),
                  AdminStatTile(label: 'Fiyatı / durumu güncellenen', value: adminNumber(_n(today['updated'])), color: tone.updated),
                  AdminStatTile(label: 'Arşive taşınan', value: '−${adminNumber(_n(today['deleted']))}', color: tone.minus),
                ]),
                const SizedBox(height: 16),
                _sourceBreakdown(
                  (today['bySource'] as Map?)?.cast<String, dynamic>() ?? const {},
                  (_statsData?['activeBySource'] as Map?)?.cast<String, dynamic>() ?? const {},
                ),
                const SizedBox(height: 14),
                AdminStatGrid(tiles: [
                  AdminStatTile(label: 'Aktif ilanlar', value: activeCount == null ? '—' : adminNumber(activeCount), color: tone.plus),
                  AdminStatTile(label: 'Piyasa arşivi', value: archivedCount == null ? '—' : adminNumber(archivedCount)),
                ]),
              ],
            ),
          ),

          // SAAT SAAT RAPOR (web panelindeki tarih süzgeçli tablo)
          AdminHourlyReport(hourly: hourly),

          // KAYNAK SENKRON DURUMU
          AdminPanel(
            icon: Icons.sync_alt,
            title: 'Kurumsal kaynakların son tam taraması',
            subtitle: 'Motor her kurumsal sitenin tüm ilan listesini aralıklarla baştan sona okur; sitede artık görünmeyen ilan '
                'arşive taşınır, geri gelen yayına alınır. Satıra dokununca son mesaj görünür.',
            child: syncStates.isEmpty
                ? const AdminEmpty(
                    icon: Icons.sync_disabled_outlined,
                    title: 'Henüz senkron kaydı yok',
                    message: 'Motor ilk turunu tamamlayınca görünür.',
                  )
                : Column(
                    children: [
                      for (var i = 0; i < syncStates.length; i++) ...[
                        if (i > 0) Divider(height: 1, color: c.border),
                        _syncRow(syncStates[i]),
                      ],
                    ],
                  ),
          ),
        ],
      ),
    );
  }

  /// Tek kaynağın envanter senkron satırı.
  Widget _syncRow(Map<String, dynamic> s) {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    final source = s['source']?.toString() ?? '';
    final status = s['lastStatus']?.toString();
    final lastRun = DateTime.tryParse(s['lastRunAt']?.toString() ?? '');
    final (String label, Color color) = switch (status) {
      'ok' => ('Tamam', tone.plus),
      'incomplete' => ('Eksik tarama', tone.updated),
      'breaker' => ('Güvenlik freni', tone.updated),
      'failed' => ('Başarısız', tone.minus),
      _ => ('—', c.faint),
    };
    final missing = _n(s['markedMissing']);

    return InkWell(
      borderRadius: BorderRadius.circular(10),
      onTap: () {
        final message = s['lastMessage']?.toString() ?? '';
        if (message.isEmpty) return;
        showDialog<void>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: Text(_sourceNames[source] ?? source),
            content: Text(message),
            actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Kapat'))],
          ),
        );
      },
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 11, horizontal: 2),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(child: Text(_sourceNames[source] ?? source, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700))),
                AdminPill(label, color: color),
              ],
            ),
            const SizedBox(height: 3),
            Text(
              lastRun == null ? 'Henüz çalışmadı' : 'Son çalışma: ${relativeTimeTr(lastRun)}',
              style: TextStyle(fontSize: 12, color: c.muted),
            ),
            const SizedBox(height: 6),
            Wrap(
              spacing: 12,
              runSpacing: 2,
              children: [
                Text('Kaynakta görülen: ${s['seen'] == null ? '—' : adminNumber(_n(s['seen']))}', style: TextStyle(fontSize: 12, color: c.muted)),
                for (final (label, field, color) in [
                  ('Güncellenen', 'updated', tone.updated),
                  ('Geri alınan', 'reactivated', tone.plus),
                  ('Arşivlenen', 'archived', tone.minus),
                ])
                  Text(
                    '$label: ${adminNumber(_n(s[field]))}',
                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: _n(s[field]) > 0 ? color : c.faint),
                  ),
                if (missing > 0) Text('İzlemede: $missing', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: tone.updated)),
              ],
            ),
          ],
        ),
      ),
    );
  }

  /// Kaynak bazında: aktif envanter ve bugün motorun yeni eklediği / güncellediği / arşive taşıdığı ilanlar.
  /// Arabam sunucudan çekilemediği için (Cloudflare) onu PC'deki bekçi ve elle tarama besler; satır bunu açıkça yazar.
  Widget _sourceBreakdown(Map<String, dynamic> bySource, Map<String, dynamic> active) {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    const keys = ['arabam', 'dod', 'otokoc', 'otoplus', 'otomerkezi', 'carvak', 'vavacars', 'ikinciyeni'];
    final names = keys.where((k) => active.containsKey(k) || bySource.containsKey(k)).toList()
      ..sort((a, b) => _n(active[b]).compareTo(_n(active[a])));
    if (names.isEmpty) return const SizedBox.shrink();
    final head = TextStyle(fontSize: 11.5, color: c.muted, fontWeight: FontWeight.w700);
    Widget cell(String text, {Color? color, bool bold = false}) => Expanded(
          flex: 5,
          child: Text(text, textAlign: TextAlign.right, style: AppText.num(size: 12.5, weight: bold ? FontWeight.w700 : FontWeight.w500, color: color)),
        );

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('Kaynaklara göre bugün', style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
        const SizedBox(height: 8),
        Row(
          children: [
            Expanded(flex: 8, child: Text('Kaynak', style: head)),
            for (final h in const ['Aktif', 'Yeni', 'Güncel', 'Arşiv'])
              Expanded(flex: 5, child: Text(h, textAlign: TextAlign.right, style: head)),
          ],
        ),
        const SizedBox(height: 6),
        Divider(height: 1, color: c.border),
        for (final key in names)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 7),
            child: Row(
              children: [
                Expanded(flex: 8, child: Text(_sourceNames[key] ?? key, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600))),
                cell(adminNumber(_n(active[key])), color: c.muted),
                // Sıfırlar soluk: renkli hücre yalnızca o kaynakta gerçekten bir şey olduğunu gösterir.
                for (final (field, color) in [('inserted', tone.plus), ('updated', tone.updated), ('deleted', tone.minus)])
                  cell(
                    adminNumber(_n((bySource[key] as Map?)?[field])),
                    color: _n((bySource[key] as Map?)?[field]) > 0 ? color : c.faint,
                    bold: _n((bySource[key] as Map?)?[field]) > 0,
                  ),
              ],
            ),
          ),
        const SizedBox(height: 6),
        Text(
          'Arabam sunucudan çekilemiyor (Cloudflare engeli); Arabam ilanlarını PC\'deki bekçi ve elle tarama besliyor. '
          'Diğer kaynaklar küçük olduğu için günde birkaç on yeni ilan normaldir.',
          style: TextStyle(fontSize: 11.5, color: c.muted, height: 1.4),
        ),
      ],
    );
  }

  // ---------------------------------------------------------------------------
  // ŞİKAYETLER + TALEPLER
  // ---------------------------------------------------------------------------
  Widget _buildReportsTab() {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    return RefreshIndicator(
      onRefresh: _loadAllData,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: _listPadding,
        children: [
          AdminPanel(
            icon: Icons.flag_outlined,
            title: 'İlan şikayetleri',
            subtitle: 'İlan sayfasındaki "İlanı bildir" ile gelen açık şikayetler',
            child: _reports.isEmpty
                ? AdminEmpty(icon: Icons.check_circle_outline, title: 'Bekleyen açık şikayet yok', color: tone.plus)
                : Column(
                    children: [
                      for (final r in _reports) _reportCard(r, c, tone),
                    ],
                  ),
          ),
          AdminRequestsSection(
            refresh: _refreshTick,
            onActiveCount: (count) {
              if (mounted && count != _openRequests) setState(() => _openRequests = count);
            },
          ),
        ],
      ),
    );
  }

  Widget _reportCard(Map<String, dynamic> r, AppColors c, AdminTone tone) {
    final id = r['_id']?.toString() ?? '';
    final car = r['car'] as Map<String, dynamic>?;
    final reporter = r['reporter'] as Map<String, dynamic>?;
    final reason = r['reason']?.toString() ?? 'Şikayet';
    final details = r['details']?.toString() ?? '';

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: c.surface2,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: c.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 6,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              AdminPill(reason, color: tone.minus),
              Text(reporter?['name']?.toString() ?? 'Kullanıcı', style: TextStyle(fontSize: 12.5, color: c.muted)),
            ],
          ),
          if (car != null) ...[
            const SizedBox(height: 8),
            Text(car['title']?.toString() ?? 'İlan', style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700, height: 1.3)),
            const SizedBox(height: 2),
            Text(
              '${car['city'] ?? ''} · ₺${adminNumber(_n(car['price']))}',
              style: AppText.num(size: 12.5, color: adminAccentText(context)),
            ),
          ],
          if (details.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text(details, style: TextStyle(fontSize: 13, color: c.muted, height: 1.4)),
          ],
          const SizedBox(height: 12),
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              OutlinedButton(onPressed: () => _handleResolveReport(id, 'dismissed'), child: const Text('Reddet')),
              const SizedBox(width: 8),
              FilledButton(onPressed: () => _handleResolveReport(id, 'reviewed'), child: const Text('İncelendi')),
            ],
          ),
        ],
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // İŞLETME HESABI BAŞVURULARI
  // ---------------------------------------------------------------------------
  Widget _buildBusinessTab() {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    return RefreshIndicator(
      onRefresh: _loadBusiness,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: _listPadding,
        children: [
          AdminPanel(
            icon: Icons.storefront_outlined,
            title: 'Kurumsal işletme başvuruları',
            subtitle: 'Galeri hesabı isteyen kullanıcılar; onaylanınca ilanlarında işletme adı görünür.',
            child: _business.isEmpty
                ? AdminEmpty(icon: Icons.verified_outlined, title: 'Bekleyen başvuru yok', color: tone.info)
                : Column(
                    children: [
                      for (final b in _business)
                        Container(
                          margin: const EdgeInsets.only(bottom: 12),
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: c.surface2,
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: c.border),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                b['businessName']?.toString() ?? 'Galeri',
                                style: AppText.display(size: 16, weight: FontWeight.w700, color: adminAccentText(context)),
                              ),
                              const SizedBox(height: 4),
                              Text('Yetkili: ${b['name'] ?? ''} · ${b['email'] ?? ''}', style: TextStyle(fontSize: 12.5, color: c.muted)),
                              if ((b['businessPhone']?.toString() ?? '').isNotEmpty)
                                Text('Telefon: ${b['businessPhone']}', style: TextStyle(fontSize: 12.5, color: c.muted)),
                              const SizedBox(height: 12),
                              Row(
                                mainAxisAlignment: MainAxisAlignment.end,
                                children: [
                                  OutlinedButton(
                                    onPressed: () => _handleReviewBusiness(b['_id']?.toString() ?? '', false),
                                    child: Text('Reddet', style: TextStyle(color: tone.minus)),
                                  ),
                                  const SizedBox(width: 8),
                                  FilledButton(
                                    onPressed: () => _handleReviewBusiness(b['_id']?.toString() ?? '', true),
                                    child: const Text('Onayla'),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                    ],
                  ),
          ),
        ],
      ),
    );
  }

  // ---------------------------------------------------------------------------
  // MANUEL TARAMA VE DENETİM KAYITLARI
  // ---------------------------------------------------------------------------
  Widget _buildControlsTab() {
    return RefreshIndicator(
      onRefresh: _loadManualLogs,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: _listPadding,
        children: [
          _manualTriggerPanel(),
          _manualLogsPanel(),
        ],
      ),
    );
  }

  Widget _manualTriggerPanel() {
    final c = AppColors.of(context);
    return AdminPanel(
      icon: Icons.bolt,
      title: 'Manuel veri çekme',
      subtitle: 'Kurumsal kaynaklardan istediğin an taze ilan topla. Arabam buradan çekilmez (yalnız Türkiye IP\'si); onu '
          'evdeki bilgisayarda bekçi ve scrape.bat yürütür.',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          FilledButton.icon(
            onPressed: _isScraping ? null : () => _triggerManualScrape(source: 'all', limit: 30),
            icon: const Icon(Icons.rocket_launch_outlined, size: 18),
            label: const Text('Tüm kaynaklardan yeni ilan çek'),
          ),
          const SizedBox(height: 14),
          Text('TEK KAYNAK', style: AppText.eyebrow(context, size: 11)),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final (key, label) in _manualSources)
                ActionChip(
                  avatar: const Icon(Icons.download_outlined, size: 16),
                  label: Text(label),
                  onPressed: _isScraping ? null : () => _triggerManualScrape(source: key, limit: 20),
                ),
            ],
          ),
          const SizedBox(height: 16),
          Divider(height: 1, color: c.border),
          const SizedBox(height: 14),
          Text('ÖZEL PARAMETRELİ TARAMA', style: AppText.eyebrow(context, size: 11)),
          const SizedBox(height: 10),
          DropdownButtonFormField<String>(
            initialValue: _selectedSource,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'Platform'),
            items: [
              const DropdownMenuItem(value: 'all', child: Text('Tüm kurumsal kaynaklar')),
              for (final (key, label) in _manualSources) DropdownMenuItem(value: key, child: Text(label)),
            ],
            onChanged: (val) => setState(() => _selectedSource = val ?? 'all'),
          ),
          const SizedBox(height: 10),
          TextFormField(
            initialValue: '$_scrapeLimit',
            decoration: const InputDecoration(labelText: 'İlan sınırı', helperText: 'Örn: 20 - 50 ilan'),
            keyboardType: TextInputType.number,
            onChanged: (val) => _scrapeLimit = int.tryParse(val) ?? 30,
          ),
          const SizedBox(height: 14),
          FilledButton.icon(
            onPressed: _isScraping ? null : () => _triggerManualScrape(),
            icon: _isScraping
                ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.play_arrow_rounded),
            label: Text(_isScraping ? 'Taranıyor…' : 'Taramayı şimdi başlat'),
          ),
          if (_scrapeResult != null) ...[
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: AppTheme.accent.withValues(alpha: 0.08),
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: AppTheme.accent.withValues(alpha: 0.35)),
              ),
              child: Text(_scrapeResult!, style: TextStyle(fontSize: 13, color: adminAccentText(context), height: 1.4)),
            ),
          ],
        ],
      ),
    );
  }

  Widget _manualLogsPanel() {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    final today = turkeyToday();
    final filtered = _manualDay == null
        ? _manualLogs
        : _manualLogs.where((log) => turkeyDayOfIso(log['createdAt']?.toString()) == _manualDay).toList();
    final scanned = filtered.fold<int>(0, (sum, m) => sum + _n(m['scanned']));
    final inserted = filtered.fold<int>(0, (sum, m) => sum + _n(m['inserted']));
    final updated = filtered.fold<int>(0, (sum, m) => sum + _n(m['updated']));
    final summaryTitle = _manualDay == null
        ? 'Tüm kayıtların özeti'
        : _manualDay == today
            ? 'Bugünün manuel çekim özeti'
            : '$_manualDay manuel çekim özeti';
    final remaining = filtered.length - _logsShown;

    return AdminPanel(
      icon: Icons.receipt_long_outlined,
      title: 'Denetim kayıtları',
      subtitle: 'scrape.bat ve bu panelden yapılan elle taramalar. Kayda dokununca kaynak dağılımı açılır.',
      trailing: IconButton(icon: const Icon(Icons.sync), tooltip: 'Kayıtları yenile', onPressed: _loadManualLogs),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AdminDayFilter(
            selected: _manualDay,
            onChanged: (day) => setState(() {
              _manualDay = day;
              _logsShown = _logPageSize;
            }),
            countFor: (day) => day == null
                ? _manualLogs.length
                : _manualLogs.where((log) => turkeyDayOfIso(log['createdAt']?.toString()) == day).length,
          ),
          const SizedBox(height: 14),
          Text('$summaryTitle · ${filtered.length} işlem', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: c.muted)),
          const SizedBox(height: 8),
          LayoutBuilder(
            builder: (context, constraints) {
              final tiles = [
                AdminStatTile(label: 'Taranan', value: adminNumber(scanned)),
                AdminStatTile(label: 'Yeni ilan', value: '+${adminNumber(inserted)}', color: tone.plus),
                AdminStatTile(label: 'Güncellenen', value: adminNumber(updated), color: tone.updated),
              ];
              // Dar ekranda (≈320 dp) üç kutu yan yana sığmıyor, "Güncelle/nen" diye bölünüyordu: ızgaraya geçilir.
              if (constraints.maxWidth < 300) return AdminStatGrid(tiles: tiles);
              return IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Expanded(child: tiles[0]),
                    const SizedBox(width: 8),
                    Expanded(child: tiles[1]),
                    const SizedBox(width: 8),
                    Expanded(child: tiles[2]),
                  ],
                ),
              );
            },
          ),
          const SizedBox(height: 14),
          if (filtered.isEmpty)
            AdminEmpty(
              icon: Icons.history_toggle_off,
              title: _manualDay == today ? 'Bugün henüz elle tarama yapılmadı' : 'Bu güne ait denetim kaydı yok',
              message: 'Başka bir gün ya da "Tümü" seçilebilir.',
            )
          else ...[
            for (final log in filtered.take(_logsShown)) _manualLogCard(log),
            if (remaining > 0)
              TextButton.icon(
                onPressed: () => setState(() => _logsShown += _logPageSize),
                icon: const Icon(Icons.expand_more),
                label: Text('Daha fazla göster (${remaining > _logPageSize ? _logPageSize : remaining} / $remaining)'),
              ),
          ],
        ],
      ),
    );
  }

  Widget _manualLogCard(Map<String, dynamic> log) {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    final created = DateTime.tryParse(log['createdAt']?.toString() ?? '');
    final inserted = _n(log['inserted']);

    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      child: Material(
        color: c.surface2,
        borderRadius: BorderRadius.circular(12),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: () => _showManualLogDetail(log),
          child: Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(12), border: Border.all(color: c.border)),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Text(
                        log['label']?.toString() ?? 'Manuel tarama',
                        style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700, height: 1.3),
                      ),
                    ),
                    Icon(Icons.chevron_right, size: 18, color: c.faint),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  [
                    if (created != null) turkeyDateTimeOf(created),
                    log['actor']?.toString() ?? 'Yönetici',
                  ].join(' · '),
                  style: TextStyle(fontSize: 12, color: c.muted),
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 12,
                  runSpacing: 4,
                  children: [
                    Text('Taranan ${adminNumber(_n(log['scanned']))}', style: TextStyle(fontSize: 12.5, color: c.muted)),
                    Text('+$inserted yeni', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: inserted > 0 ? tone.plus : c.faint)),
                    Text('${_n(log['updated'])} güncel',
                        style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: _n(log['updated']) > 0 ? tone.updated : c.faint)),
                    Text('${_n(log['durationSeconds'])} sn', style: TextStyle(fontSize: 12.5, color: c.faint)),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  void _showManualLogDetail(Map<String, dynamic> log) {
    final label = log['label']?.toString() ?? 'Manuel tarama raporu';
    final actor = log['actor']?.toString() ?? 'Yönetici';
    final source = log['source']?.toString() ?? 'all';
    final message = log['message']?.toString();
    final bySource = log['bySource'] as Map<String, dynamic>?;
    final created = DateTime.tryParse(log['createdAt']?.toString() ?? '');

    showModalBottomSheet<void>(
      context: context,
      useSafeArea: true,
      isScrollControlled: true,
      builder: (ctx) {
        final c = AppColors.of(ctx);
        final tone = AdminTone.of(ctx);
        return DraggableScrollableSheet(
          initialChildSize: 0.6,
          maxChildSize: 0.9,
          minChildSize: 0.4,
          expand: false,
          builder: (_, scrollController) => ListView(
            controller: scrollController,
            padding: EdgeInsets.fromLTRB(20, 0, 20, 20 + sheetBottomInset(ctx)),
            children: [
              Text(label, style: AppText.display(size: 17, weight: FontWeight.w700)),
              const SizedBox(height: 4),
              Text(
                [
                  if (created != null) turkeyDateTimeOf(created),
                  'Yapan: $actor',
                  'Kaynak: ${_sourceNames[source] ?? (source == 'all' ? 'tümü' : source)}',
                ].join(' · '),
                style: TextStyle(fontSize: 12.5, color: c.muted),
              ),
              const SizedBox(height: 16),
              AdminStatGrid(tiles: [
                AdminStatTile(label: 'Taranan', value: adminNumber(_n(log['scanned']))),
                AdminStatTile(label: 'Yeni ilan', value: '+${_n(log['inserted'])}', color: tone.plus),
                AdminStatTile(label: 'Güncellenen', value: adminNumber(_n(log['updated'])), color: tone.updated),
                AdminStatTile(label: 'Süre', value: '${_n(log['durationSeconds'])} sn'),
              ]),
              const SizedBox(height: 18),
              Text('Kaynak dağılımı', style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
              const SizedBox(height: 8),
              if (bySource == null || bySource.isEmpty)
                Text('Bu işlem tek kaynak üzerinden yapıldı (${_sourceNames[source] ?? source}).', style: TextStyle(fontSize: 13, color: c.muted))
              else
                for (final entry in bySource.entries)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 6),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(_sourceNames[entry.key] ?? entry.key, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600)),
                        ),
                        Text(
                          'Çekilen ${_n((entry.value as Map?)?['fetched'] ?? (entry.value as Map?)?['scanned'])} · '
                          'kaydedilen +${_n((entry.value as Map?)?['saved'] ?? (entry.value as Map?)?['inserted'])}',
                          style: AppText.num(size: 12.5, color: c.muted),
                        ),
                      ],
                    ),
                  ),
              if (message != null && message.isNotEmpty) ...[
                const SizedBox(height: 18),
                Text('Sistem mesajı', style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700)),
                const SizedBox(height: 6),
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(color: c.surface2, borderRadius: BorderRadius.circular(10)),
                  child: Text(message, style: TextStyle(fontSize: 13, color: c.muted, height: 1.4)),
                ),
              ],
              const SizedBox(height: 20),
              FilledButton(onPressed: () => Navigator.pop(ctx), child: const Text('Kapat')),
            ],
          ),
        );
      },
    );
  }
}
