import 'package:flutter/material.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// İlan listesi (web panelindeki AdminCarsTable): son güncellenenler, üyelerin ilanları, onay bekleyenler ve reddedilenler.
/// Üye ilanı buradan yayına alınır ya da sebebiyle reddedilir; ilan kalıcı silinebilir.
class AdminListingsPage extends StatefulWidget {
  const AdminListingsPage({super.key, this.initialFilter = 'all'});

  /// all | user | pending | rejected.
  final String initialFilter;

  @override
  State<AdminListingsPage> createState() => _AdminListingsPageState();
}

class _AdminListingsPageState extends State<AdminListingsPage> {
  static const _filters = <String, ({String label, String note, String empty})>{
    'all': (label: 'Bütün ilanlar', note: 'Son eklenen ya da güncellenen 50 ilan.', empty: 'Aktif ilan bulunamadı'),
    'user': (label: 'Üye ilanları', note: 'Üyelerin siteden verdiği ilanlar.', empty: 'Üyelerin verdiği ilan yok'),
    'pending': (label: 'Onay bekleyen', note: 'Yayına çıkmadan önce karar bekleyen üye ilanları.', empty: 'Onay bekleyen ilan yok'),
    'rejected': (label: 'Reddedilen', note: 'Kurala uymadığı için yayına alınmayan ilanlar.', empty: 'Reddedilmiş ilan yok'),
  };

  final _api = ApiService();
  late String _filter = _filters.containsKey(widget.initialFilter) ? widget.initialFilter : 'all';
  List<Map<String, dynamic>>? _cars;
  Map? _counts;
  String? _error;
  String? _busy;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final filter = _filter;
    setState(() => _error = null);
    try {
      final data = await _api.fetchAdminListings(filter: filter);
      if (!mounted || filter != _filter) return;
      setState(() {
        _cars = adminMaps(data['cars']);
        _counts = data['counts'] as Map?;
      });
    } catch (e) {
      if (mounted && filter == _filter) setState(() => _error = adminError(e));
    }
  }

  Future<void> _run(String carId, String done, Future<void> Function() job) async {
    setState(() => _busy = carId);
    try {
      await job();
      if (!mounted) return;
      adminToast(context, done);
      await _load();
    } catch (e) {
      if (mounted) adminToast(context, adminError(e));
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _reject(String carId) async {
    final reason = await adminAskReason(context, title: 'İlanı reddet', hint: 'Sebep (üyeye profilinde ve bildirimde gösterilir)', action: 'Reddet');
    if (reason == null) return;
    await _run(carId, 'İlan reddedildi.', () => _api.moderateListing(carId, approve: false, reason: reason));
  }

  Future<void> _delete(String carId, String title) async {
    final ok = await adminConfirm(context, title: 'İlan silinsin mi?', text: '"$title" kalıcı olarak silinir, geri alınamaz.', action: 'Sil', danger: true);
    if (ok) await _run(carId, 'İlan silindi.', () => _api.adminDeleteCar(carId));
  }

  @override
  Widget build(BuildContext context) {
    final filter = _filters[_filter]!;
    final cars = _cars;
    return AdminPage(
      title: 'İlanlar',
      note: filter.note,
      onRefresh: _load,
      children: [
        AdminSeg<String>(
          selected: _filter,
          onChanged: (value) {
            setState(() {
              _filter = value;
              _cars = null;
            });
            _load();
          },
          options: [for (final MapEntry(:key, :value) in _filters.entries) AdminOption(key, value.label, count: (_counts?[key] as num?)?.toInt())],
        ),
        const SizedBox(height: 14),
        if (_error != null) ...[AdminFailure(_error!, onRetry: _load), const SizedBox(height: 14)],
        if (cars == null && _error == null)
          const AdminSkeleton(rows: 6, height: 96)
        else if (cars != null && cars.isEmpty)
          AdminPanel(child: AdminEmpty(icon: Icons.directions_car_outlined, title: filter.empty))
        else if (cars != null)
          AdminPanel(flush: true, child: AdminRows(topLine: false, [for (final car in cars) _row(car)])),
      ],
    );
  }

  Widget _row(Map<String, dynamic> car) {
    final c = AppColors.of(context);
    final id = car['_id']?.toString() ?? '';
    final title = car['title']?.toString() ?? '';
    final isUser = car['sourceSite'] == 'user';
    final state = car['moderationStatus']?.toString() ?? 'approved';
    final archived = car['status'] == 'removed';
    final busy = _busy == id;
    final owner = car['owner'] as Map?;
    final ownerContact = [owner?['email'], owner?['phone']].where((s) => (s?.toString() ?? '').isNotEmpty).join(', ');
    final at = DateTime.tryParse((_filter == 'all' ? car['updatedAt'] : car['createdAt'])?.toString() ?? '');
    final rejection = car['rejectionReason']?.toString() ?? '';
    final small = TextStyle(fontSize: 12.5, height: 1.4, color: c.muted);

    return AdminRow(
      onTap: () => openAdminCar(context, id),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: Text(title, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, height: 1.3))),
              const SizedBox(width: 12),
              Text(adminPrice(car['price']), style: AppText.num(size: 14, weight: FontWeight.w600)),
            ],
          ),
          Row(
            children: [
              Expanded(
                child: Text(
                  adminMeta([
                    if (!isUser) adminSourceName(car['sourceSite']),
                    car['city']?.toString() ?? '',
                    if (at != null) _filter == 'all' ? relativeTimeTr(at) : turkeyDateTimeOf(at),
                    '${adminNumber(adminInt(car['viewCount']))} bakılma',
                  ]),
                  style: small,
                ),
              ),
              AdminTrash(onPressed: busy ? null : () => _delete(id, title)),
            ],
          ),
          if (isUser) ...[
            const SizedBox(height: 4),
            Wrap(
              spacing: 8,
              runSpacing: 5,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                archived
                    ? const AdminPill('Arşivde', dot: true)
                    : switch (state) {
                        'pending' => const AdminPill('Onay bekliyor', level: AdminLevel.warn, dot: true),
                        'rejected' => const AdminPill('Reddedildi', level: AdminLevel.bad, dot: true),
                        _ => const AdminPill('Onaylı', level: AdminLevel.ok, dot: true),
                      },
                Text((owner?['name']?.toString() ?? '').isEmpty ? 'Kayıtlı üye' : owner!['name'].toString(), style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
              ],
            ),
            if (ownerContact.isNotEmpty) ...[const SizedBox(height: 3), Text(ownerContact, style: small)],
            if (state == 'rejected' && rejection.isNotEmpty) ...[const SizedBox(height: 4), Text('Sebep: $rejection', style: small)],
          ],
          if (isUser && (state == 'pending' || state == 'rejected')) ...[
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                AdminAction(
                  state == 'pending' ? 'Onayla' : 'Yayına al',
                  icon: Icons.check,
                  level: AdminLevel.ok,
                  onPressed: busy ? null : () => _run(id, 'İlan yayında.', () => _api.moderateListing(id, approve: true)),
                ),
                if (state == 'pending') AdminAction('Reddet', icon: Icons.close, onPressed: busy ? null : () => _reject(id)),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
