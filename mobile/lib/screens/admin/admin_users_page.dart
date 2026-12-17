import 'package:flutter/material.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Üyeler (web panelindeki AdminUsersTable): arama ve sayfalama sunucuda. Rol buradan değiştirilemez; yöneticilik yalnızca
/// veritabanına doğrudan yazılarak verilir.
class AdminUsersPage extends StatefulWidget {
  const AdminUsersPage({super.key});

  @override
  State<AdminUsersPage> createState() => _AdminUsersPageState();
}

class _AdminUsersPageState extends State<AdminUsersPage> {
  final _api = ApiService();
  final List<Map<String, dynamic>> _users = [];
  final Set<String> _photoRemoved = {};
  String _query = '';
  int _page = 0;
  int _total = 0;
  int _admins = 0;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({int page = 1}) async {
    final query = _query;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await _api.fetchAdminUsers(q: query, page: page);
      if (!mounted || query != _query) return;
      setState(() {
        if (page == 1) _users.clear();
        _users.addAll(adminMaps(data['users']));
        _page = page;
        _total = (data['total'] as num?)?.toInt() ?? _users.length;
        _admins = adminInt(data['admins']);
      });
    } catch (e) {
      if (mounted && query == _query) setState(() => _error = adminError(e));
    } finally {
      if (mounted && query == _query) setState(() => _loading = false);
    }
  }

  Future<void> _removePhoto(Map<String, dynamic> user) async {
    final id = user['id']?.toString() ?? '';
    final ok = await adminConfirm(
      context,
      title: 'Profil fotoğrafı kaldırılsın mı?',
      text: 'Üyenin yüklediği fotoğraf silinir; yerine adının baş harfi görünür.',
      action: 'Kaldır',
      danger: true,
    );
    if (!ok) return;
    try {
      await _api.removeUserPhoto(id);
      if (!mounted) return;
      setState(() => _photoRemoved.add(id));
      adminToast(context, 'Profil fotoğrafı kaldırıldı.');
    } catch (e) {
      if (mounted) adminToast(context, adminError(e));
    }
  }

  @override
  Widget build(BuildContext context) => AdminPage(
        title: 'Üyeler',
        note: _page == 0
            ? null
            : _query.isEmpty
                ? '${adminNumber(_total)} üye, ${adminNumber(_admins)} yönetici. En yenisi üstte.'
                : '"$_query" için ${adminNumber(_total)} üye bulundu.',
        onRefresh: _load,
        children: [
          AdminSearch(
            hint: 'Ad ya da e-posta ara',
            onSearch: (value) {
              setState(() {
                _query = value;
                _users.clear();
              });
              _load();
            },
          ),
          const SizedBox(height: 14),
          if (_error != null) ...[AdminFailure(_error!, onRetry: () => _load(page: _page + 1)), const SizedBox(height: 14)],
          if (_users.isEmpty && _loading)
            const AdminSkeleton(rows: 7, height: 74)
          else if (_users.isEmpty && _error == null)
            const AdminPanel(
              child: AdminEmpty(icon: Icons.person_search_outlined, title: 'Üye bulunamadı', message: 'Aramayı kısaltmayı ya da e-postanın bir kısmını yazmayı dene.'),
            )
          else if (_users.isNotEmpty)
            AdminPanel(
              flush: true,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  AdminRows(topLine: false, [for (final user in _users) _row(user)]),
                  if (_users.length < _total)
                    AdminMore(busy: _loading, onPressed: () => _load(page: _page + 1), summary: '${adminNumber(_users.length)} / ${adminNumber(_total)} üye'),
                ],
              ),
            ),
        ],
      );

  Widget _row(Map<String, dynamic> user) {
    final c = AppColors.of(context);
    final name = (user['name']?.toString() ?? '').trim();
    final email = user['email']?.toString() ?? '';
    final admin = user['role'] == 'admin';
    final business = user['business'] as Map?;
    final created = DateTime.tryParse(user['createdAt']?.toString() ?? '');
    final initial = (name.isNotEmpty ? name : email.isNotEmpty ? email : '?').characters.first.toUpperCase();
    final pills = [
      if (admin) const AdminPill('Yönetici', level: AdminLevel.info),
      if (business != null)
        switch (business['status']) {
          'approved' => const AdminPill('İşletme', level: AdminLevel.ok),
          'pending' => const AdminPill('İşletme onayı bekliyor', level: AdminLevel.warn),
          'rejected' => const AdminPill('İşletme başvurusu reddedildi'),
          _ => const AdminPill('İşletme hesabı'),
        },
      if (user['emailVerified'] != true) const AdminPill('E-posta doğrulanmamış', level: AdminLevel.warn),
    ];
    return AdminRow(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 40,
            height: 40,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: admin ? AppTheme.accent.withValues(alpha: 0.15) : c.surface2,
              border: Border.all(color: admin ? AppTheme.accent.withValues(alpha: 0.5) : c.border),
            ),
            child: Text(initial, style: AppText.display(size: 16, color: admin ? c.accentText : c.muted)),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(name.isEmpty ? 'Adsız üye' : name, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, height: 1.3)),
                const SizedBox(height: 1),
                Text(email, style: TextStyle(fontSize: 13, height: 1.35, color: c.muted)),
                const SizedBox(height: 3),
                Text(
                  adminMeta(['${adminNumber(adminInt(user['favorites']))} favori', if (created != null) 'kayıt ${turkeyDayOf(created)}']),
                  style: TextStyle(fontSize: 12.5, height: 1.35, color: c.muted),
                ),
                if (pills.isNotEmpty) ...[const SizedBox(height: 7), Wrap(spacing: 6, runSpacing: 6, children: pills)],
                if (user['avatarType'] == 'photo' && !_photoRemoved.contains(user['id'])) ...[
                  const SizedBox(height: 9),
                  AdminAction('Profil fotoğrafını kaldır', icon: Icons.no_photography_outlined, onPressed: () => _removePhoto(user)),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}
