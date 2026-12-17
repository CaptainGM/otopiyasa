import 'package:flutter/material.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Onay bekleyen işletme hesapları (web panelindeki BusinessApprovals). Karar üyeye bildirim ve e-postayla gider.
class AdminBusinessPage extends StatefulWidget {
  const AdminBusinessPage({super.key});

  @override
  State<AdminBusinessPage> createState() => _AdminBusinessPageState();
}

class _AdminBusinessPageState extends State<AdminBusinessPage> {
  final _api = ApiService();
  List<Map<String, dynamic>>? _items;
  String? _error;
  String? _busy;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final items = await _api.fetchPendingBusiness();
      if (mounted) setState(() => _items = items);
    } catch (e) {
      if (mounted) setState(() => _error = adminError(e));
    }
  }

  Future<void> _decide(String userId, {required bool approve}) async {
    final reason = approve
        ? ''
        : await adminAskReason(context, title: 'Başvuruyu reddet', hint: 'Sebep (üyeye bildirim ve e-postayla iletilir)', action: 'Reddet', needed: true);
    if (reason == null || !mounted) return;
    setState(() => _busy = userId);
    try {
      await _api.reviewBusiness(userId, approve: approve, reason: reason);
      if (!mounted) return;
      setState(() => _items?.removeWhere((item) => item['_id'] == userId));
      adminToast(context, approve ? 'İşletme hesabı onaylandı.' : 'Başvuru reddedildi.');
    } catch (e) {
      if (mounted) adminToast(context, adminError(e));
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    return AdminPage(
      title: 'İşletme başvuruları',
      note: 'Onaylanan hesap, ilanlarında işletme adıyla görünür.',
      onRefresh: _load,
      children: [
        if (_error != null) ...[AdminFailure(_error!, onRetry: _load), const SizedBox(height: 14)],
        if (items == null && _error == null)
          const AdminSkeleton(rows: 3, height: 110)
        else if (items != null && items.isEmpty)
          const AdminPanel(
            child: AdminEmpty(icon: Icons.storefront_outlined, title: 'Bekleyen başvuru yok', message: 'Yeni başvuru gelince yönetim giriş ekranında görünür.'),
          )
        else if (items != null)
          AdminPanel(flush: true, child: AdminRows(topLine: false, [for (final item in items) _row(item)])),
      ],
    );
  }

  Widget _row(Map<String, dynamic> item) {
    final id = item['_id']?.toString() ?? '';
    final firm = item['businessName']?.toString() ?? '';
    final busy = _busy == id;
    return AdminRow(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(firm.isEmpty ? 'Firma adı yazılmamış' : firm, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, height: 1.3)),
          const SizedBox(height: 3),
          for (final line in [item['name'], item['email'], item['businessPhone']])
            if ((line?.toString() ?? '').isNotEmpty) Text(line.toString(), style: TextStyle(fontSize: 13, height: 1.45, color: AppColors.of(context).muted)),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              AdminAction('Onayla', icon: Icons.check, level: AdminLevel.ok, onPressed: busy ? null : () => _decide(id, approve: true)),
              AdminAction('Reddet', icon: Icons.close, onPressed: busy ? null : () => _decide(id, approve: false)),
            ],
          ),
        ],
      ),
    );
  }
}
