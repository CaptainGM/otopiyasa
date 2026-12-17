import 'package:flutter/material.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// İlanlara yazılan yorumlar (web panelindeki AdminCommentsSection): okuma, arama ve uygunsuz olanı silme.
class AdminCommentsPage extends StatefulWidget {
  const AdminCommentsPage({super.key});

  @override
  State<AdminCommentsPage> createState() => _AdminCommentsPageState();
}

class _AdminCommentsPageState extends State<AdminCommentsPage> {
  final _api = ApiService();
  List<Map<String, dynamic>>? _items;
  String _query = '';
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
      final items = await _api.fetchAdminComments();
      if (mounted) setState(() => _items = items);
    } catch (e) {
      if (mounted) setState(() => _error = adminError(e));
    }
  }

  Future<void> _delete(String id) async {
    final ok = await adminConfirm(context, title: 'Yorum silinsin mi?', text: 'Yorum ilandan kaldırılır, geri alınamaz.', action: 'Sil', danger: true);
    if (!ok) return;
    setState(() => _busy = id);
    try {
      await _api.deleteAdminComment(id);
      if (!mounted) return;
      setState(() => _items?.removeWhere((item) => item['_id'] == id));
      adminToast(context, 'Yorum silindi.');
    } catch (e) {
      if (mounted) adminToast(context, adminError(e));
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  bool _matches(Map<String, dynamic> item) {
    if (_query.isEmpty) return true;
    final query = _query.toLowerCase();
    final user = item['user'] as Map?;
    return [item['text'], user?['name'], user?['email'], (item['car'] as Map?)?['title']].any((v) => (v?.toString() ?? '').toLowerCase().contains(query));
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    final shown = items?.where(_matches).toList() ?? const [];
    return AdminPage(
      title: 'Yorumlar',
      note: items == null || items.isEmpty ? null : 'İlanlara yazılan son ${adminNumber(items.length)} yorum.',
      onRefresh: _load,
      children: [
        if ((items?.length ?? 0) > 1) ...[
          AdminSearch(hint: 'Yorum, üye ya da araç ara', delay: const Duration(milliseconds: 150), onSearch: (value) => setState(() => _query = value)),
          const SizedBox(height: 14),
        ],
        if (_error != null) ...[AdminFailure(_error!, onRetry: _load), const SizedBox(height: 14)],
        if (items == null && _error == null)
          const AdminSkeleton(rows: 4, height: 104)
        else if (items != null && shown.isEmpty)
          AdminPanel(child: AdminEmpty(icon: Icons.chat_bubble_outline, title: _query.isEmpty ? 'Henüz yorum yok' : 'Aramaya uyan yorum yok'))
        else if (shown.isNotEmpty)
          AdminPanel(flush: true, child: AdminRows(topLine: false, [for (final item in shown) _row(item)])),
      ],
    );
  }

  Widget _row(Map<String, dynamic> item) {
    final c = AppColors.of(context);
    final id = item['_id']?.toString() ?? '';
    final rating = adminInt(item['rating']);
    final at = DateTime.tryParse(item['createdAt']?.toString() ?? '');
    final car = item['car'] as Map?;
    return AdminRow(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Wrap(
                  spacing: 9,
                  runSpacing: 3,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text((item['user'] as Map?)?['name']?.toString() ?? 'Silinmiş üye', style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
                    if (rating > 0)
                      Semantics(
                        label: '5 üzerinden $rating',
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            for (var n = 1; n <= 5; n++)
                              Icon(n <= rating ? Icons.star_rounded : Icons.star_outline_rounded, size: 15, color: n <= rating ? AppTheme.accent : c.faint),
                          ],
                        ),
                      ),
                    if (at != null) Text(relativeTimeTr(at), style: TextStyle(fontSize: 12.5, color: c.muted)),
                  ],
                ),
              ),
              AdminTrash(onPressed: _busy == id ? null : () => _delete(id)),
            ],
          ),
          const SizedBox(height: 2),
          Text(item['text']?.toString() ?? '', style: const TextStyle(fontSize: 14.5, height: 1.45)),
          const SizedBox(height: 8),
          AdminCarLink(
            car == null ? 'İlan silinmiş' : [car['title']?.toString() ?? '', adminPrice(car['price'])].where((s) => s.isNotEmpty).join(', '),
            carId: car?['_id']?.toString(),
            size: 13,
          ),
        ],
      ),
    );
  }
}
