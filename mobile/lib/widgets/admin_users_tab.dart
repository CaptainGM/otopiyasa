import 'dart:async';

import 'package:flutter/material.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Kullanıcı listesi (yalnızca yönetici): web panelindeki "Kullanıcılar" tablosunun karşılığı. Ad ya da e-postayla
/// aranır, 30'ar kayıt yüklenir. Rol buradan değiştirilemez; yöneticilik yalnızca veritabanına doğrudan yazılarak verilir.
class AdminUsersTab extends StatefulWidget {
  const AdminUsersTab({super.key});

  @override
  State<AdminUsersTab> createState() => _AdminUsersTabState();
}

class _AdminUsersTabState extends State<AdminUsersTab> {
  final _api = ApiService();
  final _search = TextEditingController();
  final _scroll = ScrollController();
  final List<Map<String, dynamic>> _users = [];
  Timer? _debounce;
  bool _loading = true;
  bool _loadingMore = false;
  String? _error;
  int _page = 1;
  int _total = 0;
  int _admins = 0;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.position.pixels > _scroll.position.maxScrollExtent - 300) _load(more: true);
    });
    _load();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load({bool more = false}) async {
    if (more && (_loadingMore || _users.length >= _total)) return;
    setState(() {
      if (more) {
        _loadingMore = true;
      } else {
        _loading = true;
        _page = 1;
        _error = null;
      }
    });
    try {
      final data = await _api.fetchAdminUsers(q: _search.text.trim(), page: more ? _page + 1 : 1);
      if (!mounted) return;
      final items = (data['users'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();
      setState(() {
        if (more) {
          _users.addAll(items);
          _page += 1;
        } else {
          _users
            ..clear()
            ..addAll(items);
        }
        _total = (data['total'] as num?)?.toInt() ?? _users.length;
        _admins = (data['admins'] as num?)?.toInt() ?? 0;
      });
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) {
        setState(() {
          _loading = false;
          _loadingMore = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
          child: TextField(
            controller: _search,
            decoration: const InputDecoration(hintText: 'Ad ya da e-posta ara…', prefixIcon: Icon(Icons.search)),
            onChanged: (_) {
              _debounce?.cancel();
              _debounce = Timer(const Duration(milliseconds: 400), () => _load());
            },
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 6, 16, 8),
          child: Wrap(
            alignment: WrapAlignment.start,
            spacing: 8,
            runSpacing: 6,
            children: [
              AdminPill(
                _loading ? 'Kullanıcılar yükleniyor' : '${adminNumber(_total)} kullanıcı',
                color: c.muted,
                icon: Icons.people_outline,
              ),
              if (!_loading) AdminPill('${adminNumber(_admins)} yönetici', color: adminAccentText(context), icon: Icons.shield_outlined),
            ],
          ),
        ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _error != null
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Text(
                      _error!,
                      textAlign: TextAlign.center,
                      style: TextStyle(color: c.pricey),
                    ),
                  ),
                )
              : _users.isEmpty
              ? ListView(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
                  children: const [
                    AdminEmpty(
                      icon: Icons.person_search_outlined,
                      title: 'Kullanıcı bulunamadı',
                      message: 'Aramayı kısaltmayı ya da yalnızca e-postanın bir kısmını yazmayı dene.',
                    ),
                  ],
                )
              : RefreshIndicator(
                  onRefresh: () => _load(),
                  child: ListView.separated(
                    controller: _scroll,
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                    itemCount: _users.length + (_loadingMore ? 1 : 0),
                    separatorBuilder: (_, _) => const SizedBox(height: 8),
                    itemBuilder: (context, i) {
                      if (i >= _users.length) {
                        return const Padding(
                          padding: EdgeInsets.all(12),
                          child: Center(child: CircularProgressIndicator()),
                        );
                      }
                      return _userCard(_users[i], c);
                    },
                  ),
                ),
        ),
      ],
    );
  }

  Widget _userCard(Map<String, dynamic> u, AppColors c) {
    final tone = AdminTone.of(context);
    final isAdmin = u['role'] == 'admin';
    final business = u['business'] as Map<String, dynamic>?;
    final created = DateTime.tryParse(u['createdAt']?.toString() ?? '');
    final name = (u['name']?.toString() ?? '').trim();
    final email = u['email']?.toString() ?? '';
    final verified = u['emailVerified'] == true;
    // Baş harf rengi ada göre sabit seçilir: liste renkli ama her açılışta aynı kalır. Yönetici her zaman vurgu renginde.
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final palette = [tone.info, tone.plus, isDark ? AppTheme.accent2 : const Color(0xFF0F766E), tone.updated];
    final seed = (name.isEmpty ? email : name).codeUnits.fold<int>(0, (sum, unit) => sum + unit);
    final avatarColor = isAdmin ? adminAccentText(context) : palette[seed % palette.length];
    final initial = (name.isEmpty ? (email.isEmpty ? '?' : email) : name).characters.first.toUpperCase();
    final meta = ['${u['favorites'] ?? 0} favori', if (created != null) 'kayıt ${relativeTimeTr(created)}'].join(' · ');

    return Card(
      margin: EdgeInsets.zero,
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 42,
              height: 42,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: avatarColor.withValues(alpha: 0.16),
                border: Border.all(color: avatarColor.withValues(alpha: 0.45)),
              ),
              child: Text(
                initial,
                style: AppText.display(size: 17, weight: FontWeight.w800, color: avatarColor),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Uzun ad kesilmez; rozetler sığmazsa alt satıra geçer.
                  Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(name.isEmpty ? 'Adsız kullanıcı' : name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14.5)),
                      if (isAdmin) AdminPill('yönetici', color: adminAccentText(context), icon: Icons.shield_outlined),
                      if (business != null)
                        AdminPill(
                          business['status'] == 'approved' ? 'işletme' : 'işletme (${business['status']})',
                          color: tone.info,
                          icon: Icons.storefront_outlined,
                        ),
                    ],
                  ),
                  const SizedBox(height: 3),
                  Text(email, style: TextStyle(fontSize: 12.5, color: c.muted)),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 8,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(meta, style: TextStyle(fontSize: 12, color: c.faint)),
                      if (!verified) AdminPill('e-posta doğrulanmamış', color: tone.minus, icon: Icons.mark_email_unread_outlined),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
