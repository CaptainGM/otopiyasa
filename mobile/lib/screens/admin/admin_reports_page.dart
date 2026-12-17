import 'package:flutter/material.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

enum AdminReportsView { reports, requests }

/// Şikayet sebebinin okunur adı (ilan ve sohbet şikayet formlarındaki kodlar).
String adminReportReason(Object? code) => switch (code?.toString()) {
      'satildi' => 'İlan satılmış',
      'yanlis-bilgi' => 'Yanlış/yanıltıcı bilgi',
      'dolandiricilik' => 'Dolandırıcılık şüphesi',
      'kufur-hakaret' => 'Küfür / hakaret',
      'uygunsuz' => 'Uygunsuz içerik',
      null || '' || 'diger' => 'Diğer',
      final other => other,
    };

/// İlan ve sohbet şikayetleri ile genel talep formundan gelenler (web panelindeki ReportQueue ve AdminRequestsQueue).
class AdminReportsPage extends StatefulWidget {
  const AdminReportsPage({super.key, this.initialView = AdminReportsView.reports});

  final AdminReportsView initialView;

  @override
  State<AdminReportsPage> createState() => _AdminReportsPageState();
}

class _AdminReportsPageState extends State<AdminReportsPage> {
  final _reports = GlobalKey<_ReportListState>();
  final _requests = GlobalKey<_RequestListState>();
  late AdminReportsView _view = widget.initialView;
  int? _reportCount;
  int? _requestCount;

  @override
  Widget build(BuildContext context) {
    final reports = _view == AdminReportsView.reports;
    return AdminPage(
      title: 'Şikayet ve talepler',
      note: reports ? 'Karar verilen şikayet listeden düşer.' : 'Hata bildirimi, KVKK talebi, öneri ve diğerleri. Yazdığın not üyeye görünmez.',
      onRefresh: () async => reports ? await _reports.currentState?._load() : await _requests.currentState?._load(),
      children: [
        AdminSeg<AdminReportsView>(
          selected: _view,
          onChanged: (value) => setState(() => _view = value),
          options: [
            AdminOption(AdminReportsView.reports, 'Şikayetler', count: _reportCount),
            AdminOption(AdminReportsView.requests, 'Talepler', count: _requestCount),
          ],
        ),
        const SizedBox(height: 14),
        // İki liste de yüklü kalır: sekme değişince yazılan not kaybolmaz, sayılar ikisinde de görünür.
        Offstage(offstage: !reports, child: _ReportList(key: _reports, onCount: (n) => setState(() => _reportCount = n))),
        Offstage(offstage: reports, child: _RequestList(key: _requests, onCount: (n) => setState(() => _requestCount = n))),
      ],
    );
  }
}

class _ReportList extends StatefulWidget {
  const _ReportList({super.key, required this.onCount});

  final ValueChanged<int> onCount;

  @override
  State<_ReportList> createState() => _ReportListState();
}

class _ReportListState extends State<_ReportList> {
  final _api = ApiService();
  final Set<String> _openChats = {};
  List<Map<String, dynamic>>? _items;
  String? _error;
  String? _busy;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (_error != null) setState(() => _error = null);
    try {
      final items = await _api.fetchAdminReports();
      if (!mounted) return;
      setState(() => _items = items);
      widget.onCount(items.length);
    } catch (e) {
      if (mounted) setState(() => _error = adminError(e));
    }
  }

  Future<void> _run(String id, String done, Future<void> Function() job, {bool close = false}) async {
    setState(() => _busy = id);
    try {
      await job();
      if (!mounted) return;
      adminToast(context, done);
      if (close) {
        setState(() => _items?.removeWhere((item) => item['_id'] == id));
        widget.onCount(_items?.length ?? 0);
      }
    } catch (e) {
      if (mounted) adminToast(context, adminError(e));
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _mute(String reportId, Map user, int days) async {
    final name = user['name']?.toString() ?? 'Üye';
    final ok = await adminConfirm(
      context,
      title: '$days gün susturulsun mu?',
      text: '$name bu süre boyunca teklif sohbetlerinde mesaj gönderemez; kendisine bildirim gider.',
      action: 'Sustur',
      danger: true,
    );
    if (ok) await _run(reportId, '$name $days gün susturuldu.', () => _api.moderateUser(user['_id'].toString(), action: 'mute', days: days));
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    if (_error != null) return AdminFailure(_error!, onRetry: _load);
    if (items == null) return const AdminSkeleton(rows: 3, height: 120);
    if (items.isEmpty) return const AdminPanel(child: AdminEmpty(icon: Icons.check, title: 'Açık şikayet yok'));
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [for (final item in items) _card(item)]);
  }

  Widget _card(Map<String, dynamic> item) {
    final c = AppColors.of(context);
    final id = item['_id']?.toString() ?? '';
    final car = item['car'] as Map?;
    final reported = item['reportedUser'] as Map?;
    final chat = item['chatSnapshot']?.toString() ?? '';
    final note = item['note']?.toString() ?? '';
    final at = DateTime.tryParse(item['createdAt']?.toString() ?? '');
    final busy = _busy == id;
    final open = _openChats.contains(id);
    final small = TextStyle(fontSize: 13, height: 1.4, color: c.muted);

    return AdminPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 5,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              AdminPill(adminReportReason(item['reason']), level: AdminLevel.bad),
              Text([if (chat.isNotEmpty) 'Sohbet', if (at != null) turkeyDateTimeOf(at)].join(', '), style: small),
            ],
          ),
          const SizedBox(height: 10),
          AdminCarLink(car?['title']?.toString() ?? 'Silinmiş ilan', carId: car?['_id']?.toString()),
          const SizedBox(height: 3),
          Text(
            ['Bildiren: ${(item['reporter'] as Map?)?['name'] ?? 'bilinmiyor'}', if (reported?['name'] != null) 'bildirilen: ${reported!['name']}'].join(', '),
            style: small,
          ),
          if (note.isNotEmpty) ...[const SizedBox(height: 10), Text(note, style: const TextStyle(fontSize: 14.5, height: 1.5))],
          if (open) ...[const SizedBox(height: 12), _Quote(chat)],
          const SizedBox(height: 14),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              AdminAction(
                'İşlem yapıldı',
                icon: Icons.check,
                level: AdminLevel.ok,
                onPressed: busy ? null : () => _run(id, 'Şikayet kapatıldı.', () => _api.resolveReport(id, 'reviewed'), close: true),
              ),
              AdminAction('Şikayeti reddet', onPressed: busy ? null : () => _run(id, 'Şikayet reddedildi.', () => _api.resolveReport(id, 'dismissed'), close: true)),
              if (chat.isNotEmpty)
                AdminAction(
                  open ? 'Sohbeti gizle' : 'Sohbeti oku',
                  icon: Icons.forum_outlined,
                  onPressed: () => setState(() => open ? _openChats.remove(id) : _openChats.add(id)),
                ),
            ],
          ),
          if (reported?['_id'] != null) ...[const SizedBox(height: 14), _userActions(id, reported!, busy)],
        ],
      ),
    );
  }

  /// Bildirilen üyeyi uyarma ve geçici susturma.
  Widget _userActions(String reportId, Map user, bool busy) {
    final c = AppColors.of(context);
    final mutes = adminInt(user['muteCount']);
    final small = TextStyle(fontSize: 13, height: 1.4, color: c.muted);
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: c.surface2, borderRadius: BorderRadius.circular(12)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Bildirilen üye için', style: small),
          if (mutes > 0) Text('Daha önce $mutes kez susturuldu${mutes >= 2 ? '; 30 gün düşünebilirsin' : ''}.', style: small.copyWith(color: c.pricey)),
          const SizedBox(height: 9),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              AdminAction(
                'Uyar',
                level: AdminLevel.warn,
                onPressed: busy ? null : () => _run(reportId, '${user['name'] ?? 'Üye'} uyarıldı.', () => _api.moderateUser(user['_id'].toString(), action: 'warn')),
              ),
              for (final days in const [1, 3, 7, 30]) AdminAction('$days gün sustur', level: AdminLevel.bad, onPressed: busy ? null : () => _mute(reportId, user, days)),
            ],
          ),
        ],
      ),
    );
  }
}

/// Alıntılanan metin (talep mesajı, sohbet kaydı).
class _Quote extends StatelessWidget {
  const _Quote(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: Theme.of(context).scaffoldBackgroundColor,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: AppColors.of(context).border),
        ),
        child: Text(text, style: const TextStyle(fontSize: 13.5, height: 1.5)),
      );
}

class _RequestList extends StatefulWidget {
  const _RequestList({super.key, required this.onCount});

  /// Açık ve incelemedeki talep sayısı.
  final ValueChanged<int> onCount;

  @override
  State<_RequestList> createState() => _RequestListState();
}

class _RequestListState extends State<_RequestList> {
  final _api = ApiService();
  final Map<String, TextEditingController> _notes = {};

  /// Sunucudaki not: yazılan metin bundan farklıysa "Notu kaydet" açılır.
  final Map<String, String> _savedNotes = {};
  String _filter = 'active';
  List<Map<String, dynamic>>? _items;
  String? _error;
  String? _busy;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final controller in _notes.values) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    final filter = _filter;
    if (_error != null) setState(() => _error = null);
    try {
      final items = await _api.fetchAdminRequests(status: filter);
      if (!mounted || filter != _filter) return;
      for (final item in items) {
        final id = item['id']?.toString() ?? '';
        final note = item['adminNote']?.toString() ?? '';
        final controller = _notes.putIfAbsent(id, TextEditingController.new);
        // Yazılmakta olan not ezilmez: yalnızca kaydedilmiş metinden farkı yoksa güncellenir.
        if (controller.text == (_savedNotes[id] ?? '')) controller.text = note;
        _savedNotes[id] = note;
      }
      setState(() => _items = items);
      if (filter == 'active') widget.onCount(items.length);
    } catch (e) {
      if (mounted && filter == _filter) setState(() => _error = adminError(e));
    }
  }

  Future<void> _update(String id, {String? status, String? note}) async {
    setState(() => _busy = id);
    try {
      await _api.updateAdminRequest(id, status: status, adminNote: note);
      if (!mounted) return;
      if (note != null) _savedNotes[id] = note;
      adminToast(context, note != null ? 'Not kaydedildi.' : 'Talep güncellendi.');
      await _load();
    } catch (e) {
      if (mounted) adminToast(context, adminError(e));
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AdminSeg<String>(
          selected: _filter,
          onChanged: (value) {
            setState(() {
              _filter = value;
              _items = null;
            });
            _load();
          },
          options: const [AdminOption('active', 'Açık'), AdminOption('resolved', 'Çözüldü'), AdminOption('rejected', 'Reddedildi'), AdminOption('all', 'Tümü')],
        ),
        const SizedBox(height: 14),
        if (_error != null)
          AdminFailure(_error!, onRetry: _load)
        else if (items == null)
          const AdminSkeleton(rows: 3, height: 140)
        else if (items.isEmpty)
          AdminPanel(
            child: AdminEmpty(
              icon: Icons.inbox_outlined,
              title: 'Bu görünümde talep yok',
              message: _filter == 'active' ? 'Yeni talep gelince yönetim giriş ekranında ve bildirimlerde görünür.' : null,
            ),
          )
        else
          for (final item in items) _card(item),
      ],
    );
  }

  Widget _card(Map<String, dynamic> item) {
    final c = AppColors.of(context);
    final id = item['id']?.toString() ?? '';
    final status = item['status']?.toString() ?? 'open';
    final busy = _busy == id;
    final created = DateTime.tryParse(item['createdAt']?.toString() ?? '');
    final carId = item['carId']?.toString() ?? '';
    final note = _notes[id]!;
    String text(String key, String fallback) => (item[key]?.toString() ?? '').isEmpty ? fallback : item[key].toString();

    return AdminPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              AdminPill(
                text('statusLabel', status),
                dot: true,
                level: switch (status) {
                  'in_review' => AdminLevel.info,
                  'resolved' => AdminLevel.ok,
                  'rejected' => AdminLevel.mute,
                  _ => AdminLevel.warn,
                },
              ),
              AdminPill(text('typeLabel', 'Talep')),
              if (item['fromAccount'] == true) const AdminPill('Üye', level: AdminLevel.info),
            ],
          ),
          const SizedBox(height: 10),
          Text(text('subject', 'Konu yazılmamış'), style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w600, height: 1.3)),
          const SizedBox(height: 4),
          Text(
            adminMeta([if (created != null) turkeyDateTimeOf(created), text('name', 'ad yok'), text('email', 'e-posta yok')]),
            style: TextStyle(fontSize: 12.5, height: 1.4, color: c.muted),
          ),
          const SizedBox(height: 10),
          _Quote(text('message', '')),
          if (carId.isNotEmpty) ...[
            const SizedBox(height: 10),
            AdminCarLink(text('carTitle', 'İlgili ilan'), carId: carId, size: 13.5),
          ],
          const SizedBox(height: 12),
          TextField(
            controller: note,
            minLines: 2,
            maxLines: 5,
            maxLength: 1000,
            style: const TextStyle(fontSize: 14, height: 1.4),
            decoration: const InputDecoration(hintText: 'Kendine not (üyeye görünmez)', counterText: ''),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              if (status == 'open') AdminAction('İncelemeye al', level: AdminLevel.info, onPressed: busy ? null : () => _update(id, status: 'in_review')),
              if (status == 'open' || status == 'in_review') ...[
                AdminAction('Çözüldü', icon: Icons.check, level: AdminLevel.ok, onPressed: busy ? null : () => _update(id, status: 'resolved')),
                AdminAction('Reddet', onPressed: busy ? null : () => _update(id, status: 'rejected')),
              ] else
                AdminAction('Yeniden aç', onPressed: busy ? null : () => _update(id, status: 'open')),
              ValueListenableBuilder(
                valueListenable: note,
                builder: (_, value, _) => AdminAction(
                  'Notu kaydet',
                  icon: Icons.edit_note,
                  onPressed: busy || value.text == (_savedNotes[id] ?? '') ? null : () => _update(id, note: value.text),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
