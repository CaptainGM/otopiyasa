import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/admin/admin_hour_sheet.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Sunucu motorunun tek kelimelik durumu. "Çalışıyor" demek için taze sinyal şart (bkz. src/lib/daemon-status.ts).
class AdminMotorState {
  const AdminMotorState._(this.label, this.level, this.online);

  final String label;
  final AdminLevel level;
  final bool online;

  static AdminMotorState of(Map<String, dynamic>? daemon) {
    if (daemon?['isOnline'] == true) return const AdminMotorState._('Çalışıyor', AdminLevel.ok, true);
    if (daemon?['status'] == 'stopped') return const AdminMotorState._('Durduruldu', AdminLevel.bad, false);
    return const AdminMotorState._('Sinyal yok', AdminLevel.bad, false);
  }
}

const _modeNotes = <String, String>{
  'hybrid': 'Her tur yeni ilan arar, sırası gelen kaynağın bütün listesini de doğrular.',
  'new_only': 'Yalnız yeni ilan arar; liste doğrulaması durur. Bilgisayarında temizlik betiği çalışırken bunu seç.',
  'sweep_only': 'Yalnız var olan ilanları doğrular; yeni ilan araması durur.',
};

const _syncStatus = <String, (String, AdminLevel)>{
  'ok': ('Tamam', AdminLevel.ok),
  'incomplete': ('Eksik tarama', AdminLevel.warn),
  'breaker': ('Güvenlik freni', AdminLevel.warn),
  'failed': ('Başarısız', AdminLevel.bad),
};

/// Sunucuda 7/24 çalışan motor (web panelindeki DaemonStatsPanel): durum ve komutlar, günün toplamı, saat saat iş, kaynak
/// senkronları ve son günlük satırları.
class AdminMotorPage extends StatefulWidget {
  const AdminMotorPage({super.key});

  @override
  State<AdminMotorPage> createState() => _AdminMotorPageState();
}

class _AdminMotorPageState extends State<AdminMotorPage> {
  static const _hourPage = 12;

  final _api = ApiService();
  late final AdminPoll _poll;
  Map<String, dynamic>? _data;
  String? _error;
  bool _busy = false;

  /// Komut gönderildi ama motor henüz okumadı (en geç bir sonraki turda okur).
  String? _waiting;

  /// Saatlik listenin günü (GG.AA.YYYY); null → tümü.
  String? _day = turkeyToday();
  int _hoursShown = _hourPage;

  @override
  void initState() {
    super.initState();
    _load();
    _poll = AdminPoll(this, const Duration(seconds: 25), _load);
  }

  @override
  void dispose() {
    _poll.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final data = await _api.fetchDaemonStats();
      if (mounted) {
        setState(() {
          _data = data;
          _error = null;
          _waiting = _busy ? _waiting : null;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = adminError(e));
    }
  }

  Future<void> _send(String action, {String? mode, (String, String, String)? confirm}) async {
    if (_busy) return;
    if (confirm != null && !await adminConfirm(context, title: confirm.$1, text: confirm.$2, action: confirm.$3, danger: action == 'stop')) return;
    if (!mounted) return;
    HapticFeedback.mediumImpact();
    setState(() {
      _busy = true;
      _waiting = action == 'set_mode' ? null : 'Komut gönderildi, motorun onayı bekleniyor.';
    });
    try {
      final message = await _api.daemonControl(action, mode: mode);
      if (mounted) adminToast(context, adminPlain(message));
      // Motor komutu bir sonraki turda okur; durum hemen değil birkaç saniye sonra kesinleşir.
      if (action != 'set_mode') await Future<void>.delayed(const Duration(seconds: 7));
    } catch (e) {
      if (mounted) adminToast(context, adminError(e));
    } finally {
      if (mounted) {
        setState(() => _busy = false);
        await _load();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    return AdminPage(
      title: 'Sunucu motoru',
      note: '7/24 çalışan motorun durumu, kaynak senkronları ve saat saat yaptığı iş.',
      onRefresh: _load,
      children: data == null
          ? [_error == null ? const AdminSkeleton(rows: 4, height: 120) : AdminFailure(_error!, onRetry: _load)]
          : [_statusPanel(data), _todayPanel(data), _hourlyPanel(data), _syncPanel(data), AdminLogPanel(title: 'Motor günlüğü', lines: AdminLogPanel.linesOf((data['daemon'] as Map?)?['recentLogs']), empty: 'Motor henüz günlük yazmadı.')],
    );
  }

  Widget _statusPanel(Map<String, dynamic> data) {
    final c = AppColors.of(context);
    final daemon = data['daemon'] as Map<String, dynamic>? ?? const {};
    final state = AdminMotorState.of(daemon);
    final mode = daemon['mode']?.toString() ?? 'hybrid';
    final beat = DateTime.tryParse(daemon['lastHeartbeat']?.toString() ?? '');
    final cycle = adminInt(daemon['cycle']);
    final memory = (daemon['memoryMb'] as num?)?.toInt();
    final phase = adminPlain(daemon['currentPhase']);

    return AdminPanel(
      icon: Icons.dns_outlined,
      title: 'Motor',
      badge: AdminPill(state.label, level: state.level, dot: true),
      note: _waiting ?? (phase.isEmpty ? 'Sıradaki turu bekliyor.' : phase),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AdminFigures([
            AdminFigure('Son sinyal', beat == null ? null : relativeTimeTr(beat), text: true),
            AdminFigure('Sunucu', daemon['host']?.toString(), text: true),
            AdminFigure('Tur', cycle > 0 ? adminNumber(cycle) : null),
            AdminFigure('Bellek', memory == null ? null : '${adminNumber(memory)} MB'),
          ]),
          const SizedBox(height: 18),
          Text('Çalışma biçimi', style: TextStyle(fontSize: 13, color: c.muted)),
          const SizedBox(height: 8),
          AdminSeg<String>(
            selected: mode,
            enabled: !_busy,
            onChanged: (value) => _send('set_mode', mode: value),
            options: const [AdminOption('hybrid', 'Dengeli'), AdminOption('new_only', 'Yalnız yeni ilan'), AdminOption('sweep_only', 'Yalnız doğrulama')],
          ),
          const SizedBox(height: 8),
          Text(_modeNotes[mode] ?? '', style: TextStyle(fontSize: 13, height: 1.4, color: c.muted)),
          const SizedBox(height: 16),
          if (state.online)
            IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Expanded(
                    child: OutlinedButton(
                      onPressed: _busy
                          ? null
                          : () => _send(
                                'restart',
                                confirm: ('Motor yeniden başlatılsın mı?', 'Motor kapanıp son kodu çekerek açılır; birkaç dakika sürer.', 'Yeniden başlat'),
                              ),
                      child: const Text('Yeniden başlat', textAlign: TextAlign.center),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: OutlinedButton(
                      style: OutlinedButton.styleFrom(foregroundColor: c.pricey, side: BorderSide(color: c.pricey.withValues(alpha: 0.4))),
                      onPressed: _busy
                          ? null
                          : () => _send(
                                'stop',
                                confirm: ('Motor durdurulsun mu?', 'Kurumsal kaynakların taraması ve otomatik bakım, sen yeniden başlatana kadar çalışmaz.', 'Durdur'),
                              ),
                      child: const Text('Durdur'),
                    ),
                  ),
                ],
              ),
            )
          else
            FilledButton.icon(
              onPressed: _busy ? null : () => _send('start'),
              icon: const Icon(Icons.play_arrow_rounded, size: 21),
              label: const Text('Motoru başlat'),
            ),
        ],
      ),
    );
  }

  Widget _todayPanel(Map<String, dynamic> data) {
    final c = AppColors.of(context);
    final today = data['today'] as Map<String, dynamic>? ?? const {};
    final bySource = (today['bySource'] as Map?) ?? const {};
    final active = (data['activeBySource'] as Map?) ?? const {};
    final keys = adminSourceKeys.where((k) => active.containsKey(k) || bySource.containsKey(k)).toList()
      ..sort((a, b) => adminInt(active[b]).compareTo(adminInt(active[a])));

    return AdminPanel(
      icon: Icons.today_outlined,
      title: 'Motorun bugünü',
      note: 'Yalnız sunucu motorunun işi. Bekçi ve elle tarama dahil toplam Günlük özette.',
      flush: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
            child: AdminFigures([
              AdminFigure('Yeni eklenen', '+${adminNumber(adminInt(today['inserted']))}', level: AdminLevel.ok),
              AdminFigure('Arşive giden', '−${adminNumber(adminInt(today['deleted']))}', level: AdminLevel.bad),
              AdminFigure('Güncellenen', adminNumber(adminInt(today['updated'])), level: AdminLevel.warn),
              AdminFigure('Bakılan', adminNumber(adminInt(today['scanned'])), level: AdminLevel.mute, note: 'Aynı ilan her turda yeniden sayılır'),
            ]),
          ),
          AdminRows([
            for (final key in keys)
              AdminRow(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Text.rich(
                        TextSpan(children: [
                          TextSpan(text: adminSourceName(key), style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                          TextSpan(text: '  ${adminNumber(adminInt(active[key]))} aktif', style: TextStyle(fontSize: 12.5, color: c.muted)),
                        ]),
                        style: const TextStyle(height: 1.3),
                      ),
                    ),
                    const SizedBox(width: 10),
                    AdminDelta(
                      added: adminInt((bySource[key] as Map?)?['inserted']),
                      removed: adminInt((bySource[key] as Map?)?['deleted']),
                      updated: adminInt((bySource[key] as Map?)?['updated']),
                      end: true,
                    ),
                  ],
                ),
              ),
          ]),
          Container(height: 1, color: c.border),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
            child: Text(
              'Arabam sunucudan okunamıyor; o ilanları evdeki bekçi ve elle tarama besliyor. Diğer kaynaklar küçük olduğu için günde birkaç on yeni ilan normal.',
              style: TextStyle(fontSize: 12.5, height: 1.45, color: c.muted),
            ),
          ),
        ],
      ),
    );
  }

  Widget _hourlyPanel(Map<String, dynamic> data) {
    final c = AppColors.of(context);
    final hourly = adminMaps(data['hourly']);
    final rows = _day == null ? hourly : hourly.where((r) => r['dateStr'] == _day).toList();
    // Birkaç satır kaldıysa düğme göstermeye değmez.
    final visible = rows.length - _hoursShown <= 4 ? rows : rows.take(_hoursShown).toList();
    // Kayıtların gittiği en eski gün: takvim daha eskisini önermesin (orada hiç kayıt yok).
    final firstDate = hourly.map((r) => parseTrDay(r['dateStr']?.toString())).nonNulls.fold<DateTime?>(null, (a, b) => a == null || b.isBefore(a) ? b : a);

    return AdminPanel(
      icon: Icons.schedule,
      title: 'Saat saat',
      note: 'Bir saate dokununca o saatte eklenen, fiyatı değişen ve kaldırılan ilanlar açılır.',
      flush: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 14),
            child: AdminDayFilter(
              selected: _day,
              firstDate: firstDate,
              onChanged: (day) => setState(() {
                _day = day;
                _hoursShown = _hourPage;
              }),
            ),
          ),
          if (rows.isEmpty)
            const Padding(
              padding: EdgeInsets.fromLTRB(16, 0, 16, 8),
              child: AdminEmpty(icon: Icons.schedule, title: 'Bu gün için saatlik kayıt yok', message: 'Motor son 48 saatin kaydını tutar.'),
            )
          else
            AdminRows([
              for (final row in visible)
                AdminRow(
                  chevron: true,
                  onTap: () => showAdminHourSheet(context, row),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Expanded(
                            child: Text.rich(
                              TextSpan(children: [
                                TextSpan(text: '${row['hourRange'] ?? ''}', style: AppText.num(size: 14, weight: FontWeight.w600)),
                                if (_day == null) TextSpan(text: '  ${shortTrDay('${row['dateStr'] ?? ''}')}', style: AppText.num(size: 12.5, color: c.muted)),
                              ]),
                            ),
                          ),
                          const SizedBox(width: 10),
                          AdminDelta(added: adminInt(row['inserted']), removed: adminInt(row['deleted']), updated: adminInt(row['updated']), end: true),
                        ],
                      ),
                      const SizedBox(height: 3),
                      Text('${adminNumber(adminInt(row['scanned']))} ilana bakıldı${_usedSources(row)}', style: TextStyle(fontSize: 12.5, height: 1.35, color: c.muted)),
                    ],
                  ),
                ),
            ]),
          if (rows.length > visible.length)
            AdminMore(onPressed: () => setState(() => _hoursShown += _hourPage), summary: '${visible.length} / ${rows.length} saat'),
        ],
      ),
    );
  }

  String _usedSources(Map<String, dynamic> row) {
    final count = ((row['bySource'] as Map?) ?? const {}).values.whereType<Map>().where((v) => adminInt(v['scanned']) > 0).length;
    return count == 0 ? '' : ', $count kaynak';
  }

  Widget _syncPanel(Map<String, dynamic> data) {
    final c = AppColors.of(context);
    final states = adminMaps(data['syncStates']);
    return AdminPanel(
      icon: Icons.sync,
      title: 'Kaynak senkronları',
      note: 'Her kaynağın bütün listesi belirli aralıkla baştan sona okunur: satılanlar arşive gider, geri gelenler yayına alınır.',
      flush: true,
      child: states.isEmpty
          ? const Padding(
              padding: EdgeInsets.fromLTRB(16, 0, 16, 8),
              child: AdminEmpty(icon: Icons.sync_disabled, title: 'Henüz senkron kaydı yok', message: 'Motor ilk turunu bitirince burada görünür.'),
            )
          : AdminRows([
              for (final s in states)
                AdminRow(
                  onTap: adminPlain(s['lastMessage']).isEmpty ? null : () => _openSync(s),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          Expanded(child: Text(adminSourceName(s['source']), style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600))),
                          const SizedBox(width: 8),
                          _syncPill(s),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(
                        [
                          _syncTime(s),
                          if (s['seen'] != null) '${adminNumber(adminInt(s['seen']))} ilan görüldü',
                        ].join(', '),
                        style: TextStyle(fontSize: 12.5, color: c.muted),
                      ),
                      if (adminInt(s['updated']) + adminInt(s['reactivated']) + adminInt(s['archived']) + adminInt(s['markedMissing']) > 0) ...[
                        const SizedBox(height: 5),
                        _syncFacts(s),
                      ],
                    ],
                  ),
                ),
            ]),
    );
  }

  Widget _syncPill(Map<String, dynamic> s) {
    final status = _syncStatus[s['lastStatus']];
    return status == null ? const AdminPill('Bekliyor') : AdminPill(status.$1, level: status.$2, dot: true);
  }

  String _syncTime(Map<String, dynamic> s) {
    final at = DateTime.tryParse(s['lastRunAt']?.toString() ?? '');
    return at == null ? 'Henüz çalışmadı' : relativeTimeTr(at);
  }

  Widget _syncFacts(Map<String, dynamic> s) {
    final tone = AdminTone.of(context);
    Widget value(String key, Color color) => Text(adminNumber(adminInt(s[key])), style: AppText.num(size: 12.5, weight: FontWeight.w600, color: color));
    return AdminFacts([
      if (adminInt(s['updated']) > 0) ('Güncellenen', value('updated', tone.updated)),
      if (adminInt(s['reactivated']) > 0) ('Geri gelen', value('reactivated', tone.plus)),
      if (adminInt(s['archived']) > 0) ('Arşive giden', value('archived', tone.minus)),
      if (adminInt(s['markedMissing']) > 0) ('Listede yok, izleniyor', value('markedMissing', tone.updated)),
    ]);
  }

  void _openSync(Map<String, dynamic> s) => showAdminSheet(
        context,
        title: adminSourceName(s['source']),
        note: 'Son tam tarama: ${_syncTime(s)}',
        children: (_) => [
          Align(alignment: Alignment.centerLeft, child: _syncPill(s)),
          const SizedBox(height: 14),
          Text(adminPlain(s['lastMessage']), style: const TextStyle(fontSize: 14.5, height: 1.5)),
        ],
      );
}
