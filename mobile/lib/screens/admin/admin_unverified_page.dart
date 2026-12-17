import 'package:flutter/material.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Bekçinin kaynağında henüz hiç doğrulamadığı ilanlar; sırayla kontrol edildikçe listeden düşer.
class AdminUnverifiedPage extends StatefulWidget {
  const AdminUnverifiedPage({super.key});

  @override
  State<AdminUnverifiedPage> createState() => _AdminUnverifiedPageState();
}

class _AdminUnverifiedPageState extends State<AdminUnverifiedPage> {
  final List<Map<String, dynamic>> _items = [];
  int _page = 0;
  int _pages = 1;
  int _total = 0;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load(1);
  }

  Future<void> _load(int page) async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final body = await ApiService().fetchUnverifiedListings(page);
      if (!mounted) return;
      setState(() {
        if (page == 1) _items.clear();
        _items.addAll(adminMaps(body['items']));
        _page = (body['page'] as num?)?.toInt() ?? page;
        _pages = (body['totalPages'] as num?)?.toInt() ?? 1;
        _total = (body['total'] as num?)?.toInt() ?? _items.length;
      });
    } catch (e) {
      if (mounted) setState(() => _error = adminError(e));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  String _status(Map<String, dynamic> car) {
    final text = adminPlain(car['statusText']);
    if (text.isNotEmpty) return text;
    final at = DateTime.tryParse(car['lastVerifyAttemptAt']?.toString() ?? '');
    return at == null ? 'Henüz denenmedi' : 'Denendi, ${relativeTimeTr(at)}';
  }

  @override
  Widget build(BuildContext context) => AdminPage(
        title: 'Kontrol edilmemiş',
        note: 'Kaynağında hiç doğrulanmamış ilanlar. Bekçi sırayla kontrol ettikçe buradan düşer.',
        onRefresh: () => _load(1),
        children: [
          if (_error != null) ...[AdminFailure(_error!, onRetry: () => _load(_page == 0 ? 1 : _page + 1)), const SizedBox(height: 14)],
          if (_items.isEmpty && _loading)
            const AdminSkeleton(rows: 6, height: 78)
          else if (_items.isEmpty && _error == null)
            const AdminPanel(child: AdminEmpty(icon: Icons.verified_outlined, title: 'Kontrol bekleyen ilan kalmadı'))
          else if (_items.isNotEmpty)
            AdminPanel(
              flush: true,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  AdminRows(topLine: false, [
                    for (final car in _items)
                      AdminCarRow(
                        title: car['title']?.toString() ?? '${car['brand'] ?? ''} ${car['model'] ?? ''}',
                        imageUrl: car['imageUrl']?.toString(),
                        meta: adminMeta([
                          if (car['year'] != null) '${car['year']}',
                          adminPrice(car['price']),
                          car['city']?.toString() ?? '',
                          _status(car),
                        ]),
                        onTap: () => openAdminCar(context, car['_id']?.toString()),
                      ),
                  ]),
                  if (_page < _pages) AdminMore(busy: _loading, onPressed: () => _load(_page + 1), summary: '${adminNumber(_items.length)} / ${adminNumber(_total)} ilan'),
                ],
              ),
            ),
        ],
      );
}
