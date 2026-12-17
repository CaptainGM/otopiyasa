import 'package:flutter/material.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Kaynakta deneme sonucunun ekrandaki karşılığı. Sunucu yeni bir durum döndürürse ekran bozulmaz; nötr etiketle açıklaması yazılır.
({String label, AdminLevel level, String reason, bool archived, bool retry}) adminVerifyOutcome(Map data) {
  final archived = data['archived'] == true;
  // İlan hakkında bir şey öğrenilemediyse (engel, kapalı bekçi, hata) düğme yerinde kalır; yeniden denenebilir.
  final settled = const {'active', 'gone', 'redirected', 'inventory'}.contains(data['status']?.toString());
  final (label, level) = switch (data['status']?.toString()) {
    'active' => ('Yayında', AdminLevel.ok),
    'gone' => ('Yayından kalkmış', AdminLevel.bad),
    'redirected' => ('Başka sayfaya yönleniyor', AdminLevel.warn),
    'blocked' => ('Kaynak engelledi', AdminLevel.warn),
    'inventory' => ('Envanterle kontrol ediliyor', AdminLevel.info),
    'unavailable' => ('Bekçi kapalı', AdminLevel.warn),
    'queued' || 'timeout' => ('Sırada bekliyor', AdminLevel.info),
    'error' => ('Denenemedi', AdminLevel.mute),
    _ => ('Sonuç belirsiz', AdminLevel.mute),
  };
  return (label: archived ? '$label, arşivde' : label, level: level, reason: adminPlain(data['reason'] ?? data['message']), archived: archived, retry: !archived && !settled);
}

/// En uzun süredir kaynağında doğrulanmayan ilanlar (web panelindeki OldestListingsPanel): tek tek ya da toplu denenir,
/// yayından kalkan arşive alınır.
class AdminOldestPage extends StatefulWidget {
  const AdminOldestPage({super.key});

  @override
  State<AdminOldestPage> createState() => _AdminOldestPageState();
}

class _AdminOldestPageState extends State<AdminOldestPage> {
  /// "Sürekli dene": 50'şer ilanlık en çok bu kadar tur.
  static const _rounds = 10;

  final _api = ApiService();
  final List<Map<String, dynamic>> _cars = [];
  final Map<String, Map<String, dynamic>> _results = {};
  final Set<String> _checking = {};
  String _source = 'all';
  String _sort = 'lastVerifiedAt';
  int _page = 0;
  int _pages = 1;
  int _total = 0;
  bool _loading = true;
  String? _error;

  bool _bulk = false;
  bool _continuous = false;
  ({AdminLevel level, String text})? _bulkResult;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({int page = 1}) async {
    final (source, sort) = (_source, _sort);
    bool current() => mounted && source == _source && sort == _sort;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await _api.fetchOldestListings(page: page, source: source, sortBy: sort);
      if (!current()) return;
      final meta = data['pagination'] as Map? ?? const {};
      setState(() {
        if (page == 1) _cars.clear();
        _cars.addAll(adminMaps(data['cars']));
        _page = page;
        _pages = (meta['totalPages'] as num?)?.toInt() ?? 1;
        _total = adminInt(meta['total']);
      });
    } catch (e) {
      if (current()) setState(() => _error = adminError(e));
    } finally {
      if (current()) setState(() => _loading = false);
    }
  }

  void _restart(VoidCallback change) {
    setState(() {
      change();
      _cars.clear();
      _results.clear();
    });
    _load();
  }

  /// Bekçiye bırakılan ilanın sonucu 2 saniyede bir sorulur; süre dolarsa istek kuyrukta kalır.
  Future<Map<String, dynamic>> _waitForWatcher(Map<String, dynamic> queued) async {
    final requestId = queued['requestId']?.toString() ?? '';
    final limit = Duration(milliseconds: (queued['waitMs'] as num?)?.toInt() ?? 90000);
    final watch = Stopwatch()..start();
    while (mounted && watch.elapsed < limit) {
      await Future<void>.delayed(const Duration(seconds: 2));
      if (!mounted) break;
      final data = await _api.fetchVerifyResult(requestId);
      if (data['done'] == true) return data;
    }
    return {'status': 'timeout', 'reason': 'Bekçi henüz cevap vermedi. İstek sırada; sonuç gelince ilana işlenir.'};
  }

  Future<void> _verify(String carId) async {
    setState(() => _checking.add(carId));
    try {
      var data = await _api.verifyListing(carId);
      if (data['queued'] == true) data = await _waitForWatcher(data);
      if (mounted) setState(() => _results[carId] = data);
    } catch (e) {
      if (mounted) setState(() => _results[carId] = {'status': 'error', 'reason': adminError(e)});
    } finally {
      if (mounted) setState(() => _checking.remove(carId));
    }
  }

  Future<void> _archive(String carId) async {
    setState(() => _checking.add(carId));
    try {
      await _api.verifyListing(carId, action: 'archive');
      if (!mounted) return;
      setState(() => _results[carId] = {'status': 'gone', 'reason': 'Elle arşive alındı.', 'archived': true, 'manual': true});
    } catch (e) {
      if (mounted) adminToast(context, adminError(e));
    } finally {
      if (mounted) setState(() => _checking.remove(carId));
    }
  }

  /// Yanlış ilana dokunulduysa: elle arşive alınan ilan yeniden yayına döner.
  Future<void> _restore(String carId) async {
    setState(() => _checking.add(carId));
    try {
      await _api.verifyListing(carId, action: 'restore');
      if (!mounted) return;
      setState(() => _results.remove(carId));
      adminToast(context, 'İlan yeniden yayında.');
    } catch (e) {
      if (mounted) adminToast(context, adminError(e));
    } finally {
      if (mounted) setState(() => _checking.remove(carId));
    }
  }

  Future<void> _runBulk(int limit) async {
    setState(() {
      _bulk = true;
      _bulkResult = null;
    });
    try {
      final data = await _api.bulkCleanListings(limit: limit, source: _source);
      if (!mounted) return;
      setState(() => _bulkResult = (level: AdminLevel.ok, text: adminPlain(data['message'])));
      await _load();
    } catch (e) {
      if (mounted) setState(() => _bulkResult = (level: AdminLevel.bad, text: adminError(e)));
    } finally {
      if (mounted) setState(() => _bulk = false);
    }
  }

  Future<void> _runContinuous() async {
    if (_continuous) {
      setState(() => _continuous = false);
      return;
    }
    setState(() {
      _bulk = true;
      _continuous = true;
      _bulkResult = null;
    });
    var checked = 0;
    var archived = 0;
    try {
      for (var round = 1; round <= _rounds && mounted && _continuous; round++) {
        final data = await _api.bulkCleanListings(source: _source);
        if (!mounted) return;
        checked += adminInt(data['checked']);
        archived += adminInt(data['archived']);
        setState(() => _bulkResult = (level: AdminLevel.ok, text: '$round. tur bitti (en çok $_rounds): ${adminNumber(checked)} ilan denendi, ${adminNumber(archived)} ilan arşive alındı.'));
        if (adminInt(data['checked']) == 0) break;
        await Future<void>.delayed(const Duration(milliseconds: 1500));
      }
      if (mounted) await _load();
    } catch (e) {
      if (mounted) setState(() => _bulkResult = (level: AdminLevel.bad, text: adminError(e)));
    } finally {
      if (mounted) {
        setState(() {
          _bulk = false;
          _continuous = false;
        });
      }
    }
  }

  Future<void> _pickSource() async {
    final picked = await showAdminPick(context, title: 'Kaynak', selected: _source, options: [for (final key in ['all', ...adminSourceKeys]) (key, adminSourceName(key))]);
    if (picked != null && picked != _source && mounted) _restart(() => _source = picked);
  }

  @override
  Widget build(BuildContext context) => AdminPage(
        title: 'Eski ilanlar',
        note: 'Kaynağına en uzun süredir bakılmayan ilanlar. Yayından kalkan arşive alınır, yayında olan yenilenir.',
        onRefresh: _load,
        children: [_bulkPanel(), _listPanel()],
      );

  Widget _bulkPanel() {
    final busy = _bulk || _continuous;
    final result = _bulkResult;
    return AdminPanel(
      icon: Icons.published_with_changes,
      title: 'Toplu dene',
      badge: busy ? const AdminPill('Çalışıyor', level: AdminLevel.warn, dot: true) : null,
      note: 'Sıradaki en eski ilanların kaynağına bakılır.',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              AdminAction('50 ilan', onPressed: busy ? null : () => _runBulk(50)),
              AdminAction('250 ilan', onPressed: busy ? null : () => _runBulk(250)),
              AdminAction(
                _continuous ? 'Durdur' : 'Sürekli dene (500 ilan)',
                icon: _continuous ? Icons.stop : Icons.play_arrow,
                level: _continuous ? AdminLevel.bad : AdminLevel.info,
                onPressed: _bulk && !_continuous ? null : _runContinuous,
              ),
            ],
          ),
          if (result != null) ...[const SizedBox(height: 12), AdminNotice(level: result.level, text: result.text, onClose: () => setState(() => _bulkResult = null))],
          const SizedBox(height: 12),
          Text(
            'Binlerce ilan için bilgisayardaki temizle-olu-ilanlari.bat daha hızlıdır; istekler senin bağlantından gittiği için kaynak engeline takılmaz.',
            style: TextStyle(fontSize: 12.5, height: 1.45, color: AppColors.of(context).muted),
          ),
        ],
      ),
    );
  }

  Widget _listPanel() => AdminPanel(
        icon: Icons.schedule,
        title: 'En eski ilanlar',
        note: _total > 0 ? '${adminNumber(_total)} aktif ilan, en eskisi üstte.' : null,
        flush: true,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  AdminSeg<String>(
                    selected: _sort,
                    onChanged: (value) => _restart(() => _sort = value),
                    options: const [AdminOption('lastVerifiedAt', 'Son bakılan'), AdminOption('createdAt', 'İlk eklenen')],
                  ),
                  const SizedBox(height: 10),
                  AdminAction(adminSourceName(_source), icon: Icons.expand_more, iconAtEnd: true, onPressed: _pickSource),
                ],
              ),
            ),
            if (_error != null) Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 16), child: AdminFailure(_error!, onRetry: () => _load(page: _page + 1))),
            if (_cars.isEmpty && _loading)
              const Padding(padding: EdgeInsets.fromLTRB(16, 0, 16, 16), child: AdminSkeleton(rows: 5, height: 92))
            else if (_cars.isEmpty && _error == null)
              const AdminEmpty(icon: Icons.schedule, title: 'Bu kaynakta aktif ilan yok')
            else if (_cars.isNotEmpty) ...[
              AdminRows([for (final car in _cars) _row(car)]),
              if (_page < _pages) AdminMore(busy: _loading, onPressed: () => _load(page: _page + 1), summary: '${adminNumber(_cars.length)} / ${adminNumber(_total)} ilan'),
            ],
          ],
        ),
      );

  Widget _row(Map<String, dynamic> car) {
    final c = AppColors.of(context);
    final id = car['_id']?.toString() ?? '';
    final data = _results[id];
    final result = data == null ? null : adminVerifyOutcome(data);
    final archived = result?.archived ?? false;
    final busy = _checking.contains(id);
    final verified = DateTime.tryParse(car['lastVerifiedAt']?.toString() ?? '');
    final created = DateTime.tryParse(car['createdAt']?.toString() ?? '');
    final small = TextStyle(fontSize: 12.5, height: 1.4, color: c.muted);
    return AdminCarRow(
      title: car['title']?.toString() ?? '${car['brand'] ?? ''} ${car['model'] ?? ''}',
      imageUrl: car['imageUrl']?.toString(),
      meta: adminMeta([if (adminInt(car['year']) > 0) '${car['year']}', adminPrice(car['price']), adminSourceName(car['sourceSite'])]),
      dimmed: archived && data?['manual'] != true,
      onTap: () => openAdminCar(context, id),
      below: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            ['Bakıldı: ${verified == null ? 'hiç' : relativeTimeTr(verified)}', if (created != null) 'eklendi: ${relativeTimeTr(created)}'].join(', '),
            style: small,
          ),
          if (result != null) ...[
            const SizedBox(height: 7),
            AdminPill(result.label, level: result.level, dot: true),
            if (result.reason.isNotEmpty) ...[const SizedBox(height: 4), Text(result.reason, style: small)],
          ],
        ],
      ),
      actions: [
        if (busy)
          const AdminAction('Bakılıyor…', onPressed: null)
        else if (data?['manual'] == true)
          AdminAction('Geri al', icon: Icons.undo, onPressed: () => _restore(id))
        else if (!archived) ...[
          if (result == null || result.retry) AdminAction(result == null ? 'Kaynağında dene' : 'Yeniden dene', icon: Icons.travel_explore, onPressed: () => _verify(id)),
          AdminAction('Arşivle', icon: Icons.archive_outlined, onPressed: () => _archive(id)),
        ],
      ],
    );
  }
}
