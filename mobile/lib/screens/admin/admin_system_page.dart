import 'package:flutter/material.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Sistem durumu: saatlik sağlık denetiminin bulduğu sorunlar ve site özelliklerinin canlı kontrolü (web panelindeki
/// SystemHealthCard ve FeatureStatusPanel). Aynı sağlık denetimi sorun bulunca yöneticiye e-posta ve bildirim de gönderir.
class AdminSystemPage extends StatefulWidget {
  const AdminSystemPage({super.key});

  static const groupOrder = ['Veri toplama', 'Bildirimler', 'Site özellikleri', 'Hesap', 'Denetim'];

  @override
  State<AdminSystemPage> createState() => _AdminSystemPageState();
}

class _AdminSystemPageState extends State<AdminSystemPage> {
  final _api = ApiService();
  late final AdminPoll _poll;
  Map<String, dynamic>? _health;
  Map<String, dynamic>? _features;
  String? _healthError;
  String? _featureError;
  bool _checking = false;

  @override
  void initState() {
    super.initState();
    _load();
    _poll = AdminPoll(this, const Duration(minutes: 2), _load);
  }

  @override
  void dispose() {
    _poll.cancel();
    super.dispose();
  }

  Future<void> _load() => Future.wait([_loadHealth(), _loadFeatures()]);

  Future<void> _loadHealth() async {
    try {
      final data = await _api.fetchAdminHealth();
      if (mounted) {
        setState(() {
          _health = data;
          _healthError = null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _healthError = adminError(e));
    }
  }

  /// [force]: sunucudaki önbelleği atlayıp bütün kontrolleri hemen yeniden dener.
  Future<void> _loadFeatures({bool force = false}) async {
    setState(() => _checking = true);
    try {
      final data = await _api.fetchFeatureStatus(force: force);
      if (mounted) {
        setState(() {
          _features = data;
          _featureError = null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _featureError = adminError(e));
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  String? _ago(Object? iso) {
    final at = DateTime.tryParse(iso?.toString() ?? '');
    return at == null ? null : relativeTimeTr(at);
  }

  @override
  Widget build(BuildContext context) => AdminPage(
        title: 'Sistem durumu',
        note: 'Sorun çıkarsa saatlik denetim e-posta ve bildirim de gönderir.',
        onRefresh: _load,
        children: [_healthPanel(), _featuresPanel()],
      );

  Widget _healthPanel() {
    final c = AppColors.of(context);
    final issues = adminMaps(_health?['issues']);
    final ago = _ago(_health?['checkedAt']);
    return AdminPanel(
      icon: Icons.monitor_heart_outlined,
      title: 'Sağlık denetimi',
      badge: _health == null ? null : AdminPill(issues.isEmpty ? 'Sağlıklı' : '${issues.length} sorun', level: issues.isEmpty ? AdminLevel.ok : AdminLevel.bad, dot: true),
      note: ago == null ? 'Motor, bekçi, kaynaklar ve ilan akışı' : 'Motor, bekçi, kaynaklar ve ilan akışı; $ago bakıldı',
      child: _health == null
          ? (_healthError == null ? const AdminSkeleton(rows: 2) : AdminFailure(_healthError!, onRetry: _loadHealth))
          : issues.isEmpty
              ? const AdminNotice(level: AdminLevel.ok, text: 'Her şey normal çalışıyor.')
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (final issue in issues)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 14),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Icon(
                              issue['severity'] == 'critical' ? Icons.error_outline : Icons.warning_amber_rounded,
                              size: 20,
                              color: AdminTone.of(context).level(issue['severity'] == 'critical' ? AdminLevel.bad : AdminLevel.warn),
                            ),
                            const SizedBox(width: 11),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(adminPlain(issue['title']), style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, height: 1.3)),
                                  const SizedBox(height: 3),
                                  Text(adminPlain(issue['detail']), style: TextStyle(fontSize: 13, height: 1.45, color: c.muted)),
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

  Widget _featuresPanel() {
    final results = adminMaps(_features?['results']);
    final broken = results.where((r) => r['ok'] != true).toList();
    final failing = broken.length;
    final ago = _ago(_features?['checkedAt']);
    final known = AdminSystemPage.groupOrder;
    final groups = [...known, ...results.map((r) => r['group']?.toString() ?? '').where((g) => !known.contains(g)).toSet()];

    return AdminPanel(
      icon: Icons.fact_check_outlined,
      title: 'Site özellikleri',
      badge: _features == null ? null : AdminPill(failing == 0 ? '${results.length} özellik çalışıyor' : '$failing özellikte sorun', level: failing == 0 ? AdminLevel.ok : AdminLevel.bad, dot: true),
      note: ago == null ? 'Her özellik gerçekten denenir.' : 'Her özellik gerçekten denenir; $ago bakıldı.',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Align(
            alignment: Alignment.centerLeft,
            child: AdminAction(_checking ? 'Kontrol ediliyor…' : 'Şimdi kontrol et', icon: Icons.refresh, onPressed: _checking ? null : () => _loadFeatures(force: true)),
          ),
          const SizedBox(height: 6),
          if (_features == null)
            Padding(padding: const EdgeInsets.only(top: 8), child: _featureError == null ? const AdminSkeleton(rows: 5) : AdminFailure(_featureError!, onRetry: _loadFeatures))
          else ...[
            // Sorunlu olan aranmasın diye en üstte.
            ..._group('Sorun olanlar', broken),
            for (final group in groups) ..._group(group, results.where((r) => r['group'] == group && r['ok'] == true)),
          ],
        ],
      ),
    );
  }

  List<Widget> _group(String title, Iterable<Map<String, dynamic>> results) => results.isEmpty
      ? const []
      : [
          Padding(
            padding: const EdgeInsets.only(top: 14, bottom: 4),
            child: Text(title, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: AppColors.of(context).muted)),
          ),
          for (final result in results) _feature(result),
        ];

  Widget _feature(Map<String, dynamic> result) {
    final c = AppColors.of(context);
    final ok = result['ok'] == true;
    final tint = AdminTone.of(context).level(ok ? AdminLevel.ok : AdminLevel.bad);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 7),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(ok ? Icons.check_circle : Icons.cancel, size: 20, color: tint),
          const SizedBox(width: 11),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
                  spacing: 8,
                  runSpacing: 3,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text('${result['label'] ?? result['key']}', style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, height: 1.3)),
                    if (result['ai'] == true) const AdminPill('Yapay zekâ', level: AdminLevel.info),
                  ],
                ),
                if ((result['detail']?.toString() ?? '').isNotEmpty) ...[
                  const SizedBox(height: 2),
                  Text(adminPlain(result['detail']), style: TextStyle(fontSize: 13, height: 1.4, color: ok ? c.muted : tint)),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}
