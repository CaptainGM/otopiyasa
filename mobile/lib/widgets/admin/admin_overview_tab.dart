import 'package:flutter/material.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/widgets/admin/admin_daily_summary.dart';
import 'package:otopiyasa/widgets/admin/admin_health_cards.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';
import 'package:otopiyasa/widgets/home_watcher_card.dart';

/// Yönetim panelinin "Genel" sekmesi (web panelindeki Genel sekmesinin karşılığı): günlük özet (tarih süzgeçli),
/// sayaçlar, sistem sağlığı ve site özelliklerinin canlı durumu.
class AdminOverviewTab extends StatefulWidget {
  const AdminOverviewTab({
    super.key,
    required this.stats,
    required this.openReports,
    required this.openRequests,
    required this.refresh,
    required this.onRefresh,
    required this.onOpenTab,
    required this.bottomPadding,
  });

  /// /api/admin/daemon-stats yanıtı (aktif ve arşiv sayıları buradan).
  final Map<String, dynamic>? stats;
  final int openReports;
  final int? openRequests;
  final Listenable refresh;
  final Future<void> Function() onRefresh;

  /// Başka bir sekmeye geç (sayaçlara dokununca).
  final ValueChanged<int> onOpenTab;
  final double bottomPadding;

  /// Sekme sırası (admin_screen ile aynı).
  static const tabMotor = 1;
  static const tabUsers = 5;
  static const tabReports = 6;

  @override
  State<AdminOverviewTab> createState() => _AdminOverviewTabState();
}

class _AdminOverviewTabState extends State<AdminOverviewTab> {
  final _api = ApiService();
  int? _users;
  int? _admins;
  int? _unverified;

  @override
  void initState() {
    super.initState();
    widget.refresh.addListener(_loadCounts);
    _loadCounts();
  }

  @override
  void dispose() {
    widget.refresh.removeListener(_loadCounts);
    super.dispose();
  }

  Future<void> _loadCounts() async {
    final results = await Future.wait([
      _api.fetchAdminUsers().then<Map<String, dynamic>?>((v) => v).catchError((_) => null),
      _api.fetchHomeWatcher().then<Map<String, dynamic>?>((v) => v).catchError((_) => null),
    ]);
    if (!mounted) return;
    final users = results[0];
    final watcher = results[1];
    setState(() {
      if (users != null) {
        _users = (users['total'] as num?)?.toInt();
        _admins = (users['admins'] as num?)?.toInt();
      }
      final queue = watcher?['queue'] as Map?;
      if (queue != null) _unverified = (queue['neverVerified'] as num?)?.toInt();
    });
  }

  String _count(num? value) => value == null ? '—' : adminNumber(value);

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    final stats = widget.stats;
    final active = (stats?['activeCount'] as num?)?.toInt();
    final archived = (stats?['archivedCount'] as num?)?.toInt();

    return RefreshIndicator(
      onRefresh: widget.onRefresh,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.fromLTRB(16, 16, 16, 24 + widget.bottomPadding),
        children: [
          AdminDailySummary(refresh: widget.refresh),
          AdminPanel(
            icon: Icons.dashboard_outlined,
            title: 'Sayaçlar',
            subtitle: 'Dokununca ilgili sekme ya da liste açılır',
            child: AdminStatGrid(
              tiles: [
                AdminStatTile(
                  label: 'Aktif ilan',
                  value: _count(active),
                  color: tone.plus,
                  onTap: () => widget.onOpenTab(AdminOverviewTab.tabMotor),
                ),
                AdminStatTile(label: 'Piyasa arşivi', value: _count(archived), caption: 'kalkan ilanlar'),
                AdminStatTile(
                  label: 'Kullanıcı',
                  value: _count(_users),
                  caption: _admins == null ? null : '$_admins yönetici',
                  onTap: () => widget.onOpenTab(AdminOverviewTab.tabUsers),
                ),
                AdminStatTile(
                  label: 'Kontrol edilmemiş',
                  value: _count(_unverified),
                  caption: 'bekçinin hiç bakmadığı Arabam ilanı',
                  color: (_unverified ?? 0) > 0 ? adminAccentText(context) : null,
                  onTap: () => showUnverifiedListingsSheet(context),
                ),
                AdminStatTile(
                  label: 'Açık şikayet',
                  value: _count(widget.openReports),
                  color: widget.openReports > 0 ? tone.minus : null,
                  onTap: () => widget.onOpenTab(AdminOverviewTab.tabReports),
                ),
                AdminStatTile(
                  label: 'Açık talep',
                  value: _count(widget.openRequests),
                  color: (widget.openRequests ?? 0) > 0 ? adminAccentText(context) : null,
                  onTap: () => widget.onOpenTab(AdminOverviewTab.tabReports),
                ),
              ],
            ),
          ),
          AdminHealthCard(refresh: widget.refresh),
          AdminFeatureStatusCard(refresh: widget.refresh),
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 0, 4, 8),
            child: Text(
              'Abonelik ve yorum sayaçları ile "Son aktiviteler" listesi şimdilik yalnız web panelinde.',
              style: TextStyle(fontSize: 11.5, color: c.faint, height: 1.4),
            ),
          ),
        ],
      ),
    );
  }
}
