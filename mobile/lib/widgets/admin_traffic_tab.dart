import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';
import 'package:otopiyasa/widgets/sheet_insets.dart';

/// Canlı trafik ve IP denetimi (web panelindeki VisitorTrafficPanel): son 24 saat / 7 gün / 30 gün; ziyaretçi
/// dağılımı, ülkeler, en çok gezilen sayfalar ve aranabilir canlı ziyaret akışı. Bir IP'nin tüm gezintisi alt sayfada açılır.
class AdminTrafficTab extends StatefulWidget {
  const AdminTrafficTab({super.key});

  @override
  State<AdminTrafficTab> createState() => _AdminTrafficTabState();
}

class _AdminTrafficTabState extends State<AdminTrafficTab> {
  final _api = ApiService();

  String _range = '24h';
  bool _loading = true;
  String? _error;
  Map<String, dynamic>? _trafficData;

  String _searchQuery = '';
  String _activeFilter = 'all';
  final _search = TextEditingController();

  Timer? _autoRefreshTimer;

  @override
  void initState() {
    super.initState();
    _fetch();
    _autoRefreshTimer = Timer.periodic(const Duration(seconds: 20), (_) {
      if (mounted && WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) _fetch(silent: true);
    });
  }

  @override
  void dispose() {
    _autoRefreshTimer?.cancel();
    _search.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    await _fetch();
  }

  Future<void> _fetch({bool silent = false}) async {
    final range = _range;
    try {
      final res = await _api.fetchTrafficStats(range: range);
      if (!mounted || range != _range) return;
      setState(() {
        _trafficData = res;
        _loading = false;
        _error = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        if (!silent || _trafficData == null) _error = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  void _copy(String text, String label) {
    Clipboard.setData(ClipboardData(text: text));
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text('$label panoya kopyalandı ($text)'), duration: const Duration(seconds: 2)));
  }

  void _showIpDetailSheet(String ip) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (ctx) => _IpDetailSheet(ip: ip, api: _api),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    if (_loading && _trafficData == null) {
      return const Center(child: CircularProgressIndicator());
    }

    if (_error != null && _trafficData == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.error_outline, size: 48, color: tone.minus),
              const SizedBox(height: 12),
              Text('Trafik verileri alınamadı', style: AppText.display(size: 17, weight: FontWeight.w700)),
              const SizedBox(height: 6),
              Text(
                _error!,
                textAlign: TextAlign.center,
                style: TextStyle(color: c.muted, fontSize: 13),
              ),
              const SizedBox(height: 16),
              FilledButton.icon(onPressed: _load, icon: const Icon(Icons.refresh), label: const Text('Tekrar dene')),
            ],
          ),
        ),
      );
    }

    final data = _trafficData ?? {};
    int n(dynamic v) => (v as num?)?.toInt() ?? 0;
    final userBreakdown = (data['userBreakdown'] as Map?) ?? const {};
    final registeredCount = n(userBreakdown['registered']);
    final guestCount = n(userBreakdown['guest']);
    final botCount = n(userBreakdown['bot']);
    final deviceMap = (data['deviceMap'] as Map?) ?? const {};

    final countries = (data['countries'] as List?)?.whereType<Map>().toList() ?? const [];
    final topPages = (data['topPages'] as List?)?.whereType<Map>().toList() ?? const [];
    final recentVisitors = (data['recentVisitors'] as List?)?.whereType<Map>().toList() ?? const [];

    final query = _searchQuery.toLowerCase().trim();
    final filteredVisitors = recentVisitors.where((v) {
      final isReg = v['isRegistered'] == true;
      final isBot = v['isBot'] == true || v['device'] == 'bot';
      final country = (v['country']?.toString() ?? '').toUpperCase();
      if (_activeFilter == 'users' && !isReg) return false;
      if (_activeFilter == 'guests' && (isReg || isBot)) return false;
      if (_activeFilter == 'bots' && !isBot) return false;
      if (_activeFilter == 'foreign' && country == 'TR') return false;
      if (query.isEmpty) return true;
      return [
        'ip',
        'path',
        'countryName',
        'city',
        'browser',
        'os',
        'userEmail',
        'userName',
        'botName',
      ].any((key) => (v[key]?.toString() ?? '').toLowerCase().contains(query));
    }).toList();
    final foreignCount = recentVisitors.where((v) => (v['country']?.toString() ?? '').toUpperCase() != 'TR').length;
    final rangeText = switch (_range) {
      '7d' => 'Son 7 günde',
      '30d' => 'Son 30 günde',
      _ => 'Son 24 saatte',
    };

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.fromLTRB(16, 16, 16, 24 + MediaQuery.of(context).viewPadding.bottom),
        children: [
          AdminPanel(
            icon: Icons.public,
            title: 'Canlı trafik ve IP denetimi',
            subtitle: 'Ziyaretçi IP adresleri, ülkeler, oturumlar ve gezilen sayfalar. 20 saniyede bir yenilenir.',
            trailing: _loading ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : null,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AdminChoiceChips<String>(
                  options: const [('24h', 'Son 24 saat'), ('7d', 'Son 7 gün'), ('30d', 'Son 30 gün')],
                  selected: _range,
                  onChanged: (value) {
                    if (value == _range) return;
                    setState(() => _range = value);
                    _load();
                  },
                ),
                const SizedBox(height: 14),
                AdminStatGrid(
                  tiles: [
                    AdminStatTile(
                      label: 'Toplam istek',
                      value: adminNumber(n(data['totalVisits'])),
                      icon: Icons.trending_up,
                      color: tone.info,
                    ),
                    AdminStatTile(label: 'Tekil IP', value: adminNumber(n(data['uniqueIps'])), icon: Icons.fingerprint),
                    AdminStatTile(
                      label: 'Şu an çevrim içi',
                      value: adminNumber(n(data['onlineCount'])),
                      caption: 'son 5 dk aktif',
                      icon: Icons.bolt,
                      color: tone.plus,
                    ),
                    AdminStatTile(label: 'Ülke sayısı', value: adminNumber(n(data['countryCount'])), icon: Icons.flag_outlined),
                  ],
                ),
              ],
            ),
          ),

          AdminPanel(
            title: 'Ziyaretçi dağılımı',
            subtitle: '$rangeText kaydedilen istekler',
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                AdminPill('Kayıtlı: $registeredCount', color: tone.plus, icon: Icons.person),
                AdminPill('Misafir: $guestCount', color: tone.info, icon: Icons.person_outline),
                AdminPill('Bot: $botCount', color: tone.minus, icon: Icons.smart_toy_outlined),
                AdminPill('Mobil: ${n(deviceMap['mobile'])}', color: c.muted, icon: Icons.phone_android),
                AdminPill('Masaüstü: ${n(deviceMap['desktop'])}', color: c.muted, icon: Icons.computer),
                AdminPill('Tablet: ${n(deviceMap['tablet'])}', color: c.muted, icon: Icons.tablet_mac),
              ],
            ),
          ),

          if (countries.isNotEmpty)
            AdminPanel(
              title: 'En çok ziyaret edilen ülkeler',
              trailing: Text('${countries.length} ülke', style: TextStyle(fontSize: 12.5, color: c.muted)),
              child: Column(
                children: [
                  for (final country in countries.take(6))
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 5),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Text(country['flag']?.toString() ?? '🌐', style: const TextStyle(fontSize: 16)),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  country['countryName']?.toString() ?? country['country']?.toString() ?? 'Bilinmiyor',
                                  style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600),
                                ),
                              ),
                              Text(
                                '${adminNumber(n(country['count']))} (%${((country['percentage'] as num?)?.toDouble() ?? 0).toStringAsFixed(1)})',
                                style: AppText.num(size: 12.5, color: c.muted),
                              ),
                            ],
                          ),
                          const SizedBox(height: 5),
                          ClipRRect(
                            borderRadius: BorderRadius.circular(4),
                            child: LinearProgressIndicator(
                              value: ((((country['percentage'] as num?)?.toDouble() ?? 0) / 100)).clamp(0.01, 1.0),
                              minHeight: 5,
                              backgroundColor: c.surface2,
                              valueColor: AlwaysStoppedAnimation<Color>(country['country'] == 'TR' ? tone.plus : tone.info),
                            ),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ),

          if (topPages.isNotEmpty)
            AdminPanel(
              title: 'En çok gezilen sayfalar',
              child: Column(
                children: [
                  for (final page in topPages.take(6))
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 5),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Padding(
                            padding: const EdgeInsets.only(top: 1),
                            child: Icon(Icons.link, size: 16, color: c.muted),
                          ),
                          const SizedBox(width: 8),
                          Expanded(child: Text(page['path']?.toString() ?? '/', style: AppText.num(size: 12.5))),
                          const SizedBox(width: 8),
                          AdminPill(adminNumber(n(page['count'])), color: c.muted),
                        ],
                      ),
                    ),
                ],
              ),
            ),

          AdminSectionTitle(
            'Canlı ziyaret akışı',
            trailing: Text('${filteredVisitors.length} / ${recentVisitors.length}', style: AppText.num(size: 12.5, color: c.muted)),
          ),
          TextField(
            controller: _search,
            decoration: InputDecoration(
              hintText: 'IP, sayfa, kullanıcı, şehir ya da bot ara…',
              prefixIcon: const Icon(Icons.search, size: 20),
              suffixIcon: _searchQuery.isNotEmpty
                  ? IconButton(
                      icon: const Icon(Icons.clear, size: 18),
                      tooltip: 'Temizle',
                      onPressed: () => setState(() {
                        _search.clear();
                        _searchQuery = '';
                      }),
                    )
                  : null,
            ),
            onChanged: (val) => setState(() => _searchQuery = val),
          ),
          const SizedBox(height: 10),
          AdminChoiceChips<String>(
            options: [
              ('all', 'Tümü (${recentVisitors.length})'),
              ('users', 'Üyeler ($registeredCount)'),
              ('guests', 'Misafirler ($guestCount)'),
              ('bots', 'Botlar ($botCount)'),
              ('foreign', 'Yabancı IP ($foreignCount)'),
            ],
            selected: _activeFilter,
            onChanged: (value) => setState(() => _activeFilter = value),
          ),
          const SizedBox(height: 12),
          if (filteredVisitors.isEmpty)
            const AdminEmpty(icon: Icons.person_search_outlined, title: 'Bu süzgece uyan ziyaretçi yok')
          else
            for (final v in filteredVisitors) _visitorCard(v),
        ],
      ),
    );
  }

  Widget _visitorCard(Map v) {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    final ip = v['ip']?.toString() ?? '0.0.0.0';
    final countryName = v['countryName']?.toString() ?? v['country']?.toString() ?? 'Bilinmiyor';
    final city = v['city']?.toString() ?? '';
    final path = v['path']?.toString() ?? '/';
    final device = v['device']?.toString() ?? 'other';
    final browserOs = [v['browser']?.toString() ?? '', v['os']?.toString() ?? ''].where((s) => s.isNotEmpty).join(' / ');
    final isRegistered = v['isRegistered'] == true;
    final isBot = v['isBot'] == true || device == 'bot';
    final createdAt = DateTime.tryParse(v['createdAt']?.toString() ?? '');

    final deviceIcon = switch (device) {
      'mobile' => Icons.phone_android,
      'tablet' => Icons.tablet_mac,
      'bot' => Icons.smart_toy_outlined,
      _ => Icons.computer,
    };
    final who = isRegistered
        ? AdminPill(v['userName']?.toString() ?? v['userEmail']?.toString() ?? 'Kayıtlı üye', color: tone.plus, icon: Icons.person)
        : isBot
        ? AdminPill(v['botName']?.toString() ?? 'Bot / tarayıcı', color: tone.minus, icon: Icons.smart_toy_outlined)
        : AdminPill('Misafir', color: tone.info, icon: Icons.person_outline);

    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.fromLTRB(12, 12, 6, 8),
      decoration: BoxDecoration(
        color: Theme.of(context).cardTheme.color,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: c.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.only(right: 6),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(v['flag']?.toString() ?? '🌐', style: const TextStyle(fontSize: 16)),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    city.isNotEmpty ? '$city ($countryName)' : countryName,
                    style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
                  ),
                ),
                if (createdAt != null) Text(relativeTimeTr(createdAt), style: TextStyle(fontSize: 12, color: c.muted)),
              ],
            ),
          ),
          const SizedBox(height: 8),
          // IPv6 adresleri uzun: kesilmez, satıra sığmazsa alta geçer.
          Padding(
            padding: const EdgeInsets.only(right: 6),
            child: Text(ip, style: AppText.num(size: 13, weight: FontWeight.w700)),
          ),
          const SizedBox(height: 4),
          Padding(
            padding: const EdgeInsets.only(right: 6),
            child: Text(path, style: AppText.num(size: 12.5, color: adminAccentText(context))),
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              Expanded(
                child: Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    who,
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(deviceIcon, size: 14, color: c.muted),
                        if (browserOs.isNotEmpty) ...[
                          const SizedBox(width: 4),
                          Text(browserOs, style: TextStyle(fontSize: 12, color: c.muted)),
                        ],
                      ],
                    ),
                  ],
                ),
              ),
              IconButton(
                icon: const Icon(Icons.copy, size: 18),
                tooltip: 'IP adresini kopyala',
                visualDensity: VisualDensity.compact,
                onPressed: () => _copy(ip, 'IP adresi'),
              ),
              IconButton(
                icon: const Icon(Icons.history, size: 20),
                tooltip: 'Bu IP\'nin geçmişi',
                visualDensity: VisualDensity.compact,
                onPressed: () => _showIpDetailSheet(ip),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _IpDetailSheet extends StatefulWidget {
  const _IpDetailSheet({required this.ip, required this.api});

  final String ip;
  final ApiService api;

  @override
  State<_IpDetailSheet> createState() => _IpDetailSheetState();
}

class _IpDetailSheetState extends State<_IpDetailSheet> {
  late final Future<Map<String, dynamic>> _future = widget.api.fetchIpDetail(widget.ip);

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.7,
      minChildSize: 0.4,
      maxChildSize: 0.95,
      builder: (context, controller) => FutureBuilder<Map<String, dynamic>>(
        future: _future,
        builder: (context, snapshot) {
          final data = snapshot.data;
          final visits = (data?['visits'] as List?)?.whereType<Map>().toList() ?? const [];
          final firstSeen = DateTime.tryParse(data?['firstSeen']?.toString() ?? '');
          final lastSeen = DateTime.tryParse(data?['lastSeen']?.toString() ?? '');
          return ListView(
            controller: controller,
            padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + sheetBottomInset(context)),
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('IP gezinti geçmişi', style: AppText.display(size: 17, weight: FontWeight.w700)),
                        const SizedBox(height: 4),
                        Text(widget.ip, style: AppText.num(size: 13, color: c.muted)),
                      ],
                    ),
                  ),
                  IconButton(
                    icon: const Icon(Icons.copy, size: 18),
                    tooltip: 'IP adresini kopyala',
                    onPressed: () {
                      Clipboard.setData(ClipboardData(text: widget.ip));
                      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('IP panoya kopyalandı (${widget.ip})')));
                    },
                  ),
                ],
              ),
              const SizedBox(height: 14),
              if (snapshot.connectionState != ConnectionState.done)
                const Padding(
                  padding: EdgeInsets.all(32),
                  child: Center(child: CircularProgressIndicator()),
                )
              else if (snapshot.hasError)
                Text(snapshot.error.toString().replaceFirst('Exception: ', ''), style: TextStyle(color: c.pricey))
              else ...[
                AdminStatGrid(
                  tiles: [
                    AdminStatTile(label: 'Toplam istek', value: adminNumber((data?['totalActions'] as num?) ?? 0)),
                    AdminStatTile(label: 'İlk görülme', value: firstSeen == null ? '—' : relativeTimeTr(firstSeen)),
                    AdminStatTile(label: 'Son görülme', value: lastSeen == null ? '—' : relativeTimeTr(lastSeen)),
                  ],
                ),
                const SizedBox(height: 12),
                if (visits.isEmpty)
                  const AdminEmpty(icon: Icons.history_toggle_off, title: 'Kayıt bulunamadı')
                else
                  for (final item in visits) ...[
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 9),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Padding(
                            padding: const EdgeInsets.only(top: 2),
                            child: Icon(Icons.timeline, size: 18, color: c.muted),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(item['path']?.toString() ?? '/', style: AppText.num(size: 13, weight: FontWeight.w600)),
                                const SizedBox(height: 2),
                                Text(
                                  [item['browser']?.toString() ?? '', item['os']?.toString() ?? ''].where((s) => s.isNotEmpty).join(' / '),
                                  style: TextStyle(fontSize: 12, color: c.muted),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(width: 8),
                          Text(
                            DateTime.tryParse(item['createdAt']?.toString() ?? '') == null
                                ? ''
                                : relativeTimeTr(DateTime.parse(item['createdAt'].toString())),
                            style: TextStyle(fontSize: 12, color: c.muted),
                          ),
                        ],
                      ),
                    ),
                    Divider(height: 1, color: c.border),
                  ],
              ],
            ],
          );
        },
      ),
    );
  }
}
