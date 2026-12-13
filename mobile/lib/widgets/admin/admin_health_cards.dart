import 'dart:async';

import 'package:flutter/material.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Sistem sağlığı (web panelindeki SystemHealthCard): sorun yoksa tek satır, varsa her sorun ayrı.
/// Aynı denetim saatte bir motorda çalışıp yöneticiye e-posta ve bildirim gönderir (bkz. src/lib/health-check.ts).
class AdminHealthCard extends StatefulWidget {
  const AdminHealthCard({super.key, this.refresh});

  final Listenable? refresh;

  @override
  State<AdminHealthCard> createState() => _AdminHealthCardState();
}

class _AdminHealthCardState extends State<AdminHealthCard> {
  late Future<Map<String, dynamic>> _future = ApiService().fetchAdminHealth();

  @override
  void initState() {
    super.initState();
    widget.refresh?.addListener(_reload);
  }

  @override
  void dispose() {
    widget.refresh?.removeListener(_reload);
    super.dispose();
  }

  void _reload() {
    if (mounted) setState(() => _future = ApiService().fetchAdminHealth());
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    return FutureBuilder<Map<String, dynamic>>(
      future: _future,
      builder: (context, snapshot) {
        final data = snapshot.data;
        final issues = (data?['issues'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();
        final checked = DateTime.tryParse(data?['checkedAt']?.toString() ?? '');
        final time = checked == null ? '' : turkeyDateTimeOf(checked).substring(11);
        return AdminPanel(
          icon: Icons.monitor_heart_outlined,
          title: 'Sistem sağlığı',
          subtitle: time.isEmpty ? 'Denetleniyor…' : '$time denetimi · saatte bir sunucu motorundan, günde bir GitHub zamanlayıcısından',
          child: snapshot.connectionState == ConnectionState.waiting && data == null
              ? const Padding(padding: EdgeInsets.all(12), child: Center(child: CircularProgressIndicator()))
              : snapshot.hasError && data == null
                  ? Text(snapshot.error.toString().replaceFirst('Exception: ', ''), style: TextStyle(color: c.pricey))
                  : issues.isEmpty
                      ? _StatusBanner(
                          ok: true,
                          text: 'Sistem sağlıklı. Sunucu motoru, bekçi, kaynaklar ve ilan akışı normal. Bir şey bozulursa e-posta ve bildirim gelir.',
                        )
                      : Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            _StatusBanner(ok: false, text: '${issues.length} sorun bulundu'),
                            const SizedBox(height: 10),
                            for (final issue in issues)
                              Padding(
                                padding: const EdgeInsets.only(bottom: 10),
                                child: Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Icon(
                                      issue['severity'] == 'critical' ? Icons.error_outline : Icons.warning_amber_rounded,
                                      size: 18,
                                      color: issue['severity'] == 'critical' ? tone.minus : tone.updated,
                                    ),
                                    const SizedBox(width: 10),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(issue['title']?.toString() ?? '', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                                          const SizedBox(height: 2),
                                          Text(issue['detail']?.toString() ?? '', style: TextStyle(fontSize: 12.5, color: c.muted, height: 1.4)),
                                        ],
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                          ],
                        ),
        );
      },
    );
  }
}

class _StatusBanner extends StatelessWidget {
  const _StatusBanner({required this.ok, required this.text});

  final bool ok;
  final String text;

  @override
  Widget build(BuildContext context) {
    final tone = AdminTone.of(context);
    final color = ok ? tone.plus : tone.minus;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(ok ? Icons.check_circle : Icons.error_outline, size: 18, color: color),
          const SizedBox(width: 10),
          Expanded(child: Text(text, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: color, height: 1.4))),
        ],
      ),
    );
  }
}

/// Site özelliklerinin canlı durumu (web panelindeki FeatureStatusPanel): grup grup yeşil tik / kırmızı çarpı.
/// "Şimdi kontrol et" tüm kontrolleri hemen yeniden dener; kendiliğinden 2 dakikada bir yenilenir.
class AdminFeatureStatusCard extends StatefulWidget {
  const AdminFeatureStatusCard({super.key, this.refresh});

  final Listenable? refresh;

  static const groupOrder = ['Veri toplama', 'Bildirimler', 'Site özellikleri', 'Hesap', 'Denetim'];

  @override
  State<AdminFeatureStatusCard> createState() => _AdminFeatureStatusCardState();
}

class _AdminFeatureStatusCardState extends State<AdminFeatureStatusCard> {
  final _api = ApiService();
  Map<String, dynamic>? _data;
  String? _error;
  bool _loading = false;
  bool _expanded = false;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    widget.refresh?.addListener(_reload);
    _loading = true;
    _fetch();
    _timer = Timer.periodic(const Duration(minutes: 2), (_) {
      if (mounted && WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) _reload();
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    widget.refresh?.removeListener(_reload);
    super.dispose();
  }

  void _reload({bool force = false}) {
    if (!mounted) return;
    setState(() => _loading = true);
    _fetch(force: force);
  }

  Future<void> _fetch({bool force = false}) async {
    try {
      final data = await _api.fetchFeatureStatus(force: force);
      if (!mounted) return;
      setState(() {
        _data = data;
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    final data = _data;
    final results = (data?['results'] as List?)?.whereType<Map>().toList() ?? const [];
    final summary = (data?['summary'] as Map?) ?? const {};
    final failing = (summary['failing'] as num?)?.toInt() ?? 0;
    final allOk = summary['allOk'] == true;
    final checkedAt = DateTime.tryParse(data?['checkedAt']?.toString() ?? '');
    // Sorun varsa liste kendiliğinden açık gelir; hepsi çalışıyorsa tek satır özet yeter.
    final open = _expanded || (data != null && !allOk);

    return AdminPanel(
      icon: Icons.fact_check_outlined,
      title: 'Site özellikleri',
      subtitle: checkedAt == null ? 'Kontrol ediliyor…' : 'Son kontrol: ${relativeTimeTr(checkedAt)}',
      trailing: _loading ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : null,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (data == null && _error != null)
            Text('Durum alınamadı: $_error', style: TextStyle(color: c.pricey, fontSize: 13))
          else if (data == null)
            const Padding(padding: EdgeInsets.all(12), child: Center(child: CircularProgressIndicator()))
          else ...[
            InkWell(
              borderRadius: BorderRadius.circular(10),
              onTap: () => setState(() => _expanded = !_expanded),
              child: _StatusBanner(ok: allOk, text: allOk ? 'Tüm özellikler çalışıyor (${results.length})' : '$failing özellikte sorun var'),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                OutlinedButton.icon(
                  onPressed: _loading ? null : () => _reload(force: true),
                  icon: const Icon(Icons.refresh, size: 18),
                  label: Text(_loading ? 'Kontrol ediliyor…' : 'Şimdi kontrol et'),
                ),
                if (allOk)
                  TextButton.icon(
                    onPressed: () => setState(() => _expanded = !_expanded),
                    icon: Icon(_expanded ? Icons.expand_less : Icons.expand_more, size: 18),
                    label: Text(_expanded ? 'Listeyi kapat' : 'Tek tek göster'),
                  ),
              ],
            ),
            if (open)
              for (final group in AdminFeatureStatusCard.groupOrder)
                if (results.any((r) => r['group'] == group)) ...[
                  const SizedBox(height: 14),
                  Text(group.toUpperCase(), style: AppText.eyebrow(context, size: 11)),
                  const SizedBox(height: 6),
                  for (final r in results.where((r) => r['group'] == group))
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 5),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _Mark(ok: r['ok'] == true, checking: _loading && r['ok'] != true),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Wrap(
                                  spacing: 6,
                                  crossAxisAlignment: WrapCrossAlignment.center,
                                  children: [
                                    Text('${r['label'] ?? r['key']}', style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700, height: 1.3)),
                                    if (r['ai'] == true) AdminPill('YZ', color: c.fair),
                                  ],
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  _loading && r['ok'] != true ? 'Kontrol devam ediyor (yeniden deneniyor)…' : '${r['detail'] ?? ''}',
                                  style: TextStyle(
                                    fontSize: 12,
                                    height: 1.35,
                                    color: r['ok'] == true ? c.muted : tone.minus,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                ],
          ],
        ],
      ),
    );
  }
}

class _Mark extends StatelessWidget {
  const _Mark({required this.ok, this.checking = false});

  final bool ok;
  final bool checking;

  @override
  Widget build(BuildContext context) {
    final tone = AdminTone.of(context);
    final color = checking ? tone.updated : ok ? tone.plus : tone.minus;
    return Container(
      width: 22,
      height: 22,
      margin: const EdgeInsets.only(top: 1),
      decoration: BoxDecoration(color: color.withValues(alpha: 0.16), shape: BoxShape.circle),
      child: Icon(checking ? Icons.more_horiz : ok ? Icons.check : Icons.close, size: 14, color: color),
    );
  }
}
