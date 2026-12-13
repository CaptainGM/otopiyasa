import 'package:flutter/material.dart';
import 'package:otopiyasa/screens/detail_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Genel talep formundan gelen kayıtlar (web panelindeki AdminRequestsQueue): şikayet, hata bildirimi, KVKK talebi,
/// öneri. Kullanıcıya görünmeyen not eklenir, durum değiştirilir (incelemeye al, çözüldü, reddet, yeniden aç).
class AdminRequestsSection extends StatefulWidget {
  const AdminRequestsSection({super.key, this.refresh, this.onActiveCount});

  final Listenable? refresh;

  /// Açık ve incelemedeki talep sayısı her yüklemede bildirilir (sekme rozeti için).
  final ValueChanged<int>? onActiveCount;

  @override
  State<AdminRequestsSection> createState() => _AdminRequestsSectionState();
}

class _AdminRequestsSectionState extends State<AdminRequestsSection> {
  final _api = ApiService();
  final Map<String, TextEditingController> _notes = {};
  String _filter = 'active';
  List<Map<String, dynamic>>? _items;
  String? _error;
  String? _busy;

  static const _filters = [
    ('active', 'Açık ve incelemede'),
    ('resolved', 'Çözüldü'),
    ('rejected', 'Reddedildi'),
    ('all', 'Tümü'),
  ];

  @override
  void initState() {
    super.initState();
    widget.refresh?.addListener(_load);
    _load();
  }

  @override
  void dispose() {
    widget.refresh?.removeListener(_load);
    for (final controller in _notes.values) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    final filter = _filter;
    try {
      final items = await _api.fetchAdminRequests(status: filter);
      if (!mounted || filter != _filter) return;
      for (final item in items) {
        final id = item['id']?.toString() ?? '';
        final note = item['adminNote']?.toString() ?? '';
        final controller = _notes.putIfAbsent(id, () => TextEditingController(text: note));
        // Yazılmakta olan notu ezme: yalnızca alan boşken ya da sunucudakiyle aynıyken güncelle.
        if (controller.text.isEmpty) controller.text = note;
      }
      setState(() {
        _items = items;
        _error = null;
      });
      if (filter == 'active') widget.onActiveCount?.call(items.length);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    }
  }

  Future<void> _update(String id, {String? status, String? note}) async {
    setState(() => _busy = id);
    try {
      await _api.updateAdminRequest(id, status: status, adminNote: note);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(note != null ? 'Not kaydedildi.' : 'Talep güncellendi.')),
      );
      await _load();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))));
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Color _statusColor(BuildContext context, String status) {
    final tone = AdminTone.of(context);
    return switch (status) {
      'in_review' => tone.info,
      'resolved' => tone.plus,
      'rejected' => tone.minus,
      _ => adminAccentText(context),
    };
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final items = _items;
    return AdminPanel(
      icon: Icons.mark_email_unread_outlined,
      title: 'Talepler (genel form)',
      subtitle: 'Şikayet, hata bildirimi, KVKK talebi, öneri ve diğerleri. Not kullanıcıya görünmez.',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AdminChoiceChips<String>(
            options: _filters,
            selected: _filter,
            onChanged: (value) {
              setState(() {
                _filter = value;
                _items = null;
              });
              _load();
            },
          ),
          const SizedBox(height: 14),
          if (_error != null && items == null)
            Text('Talepler yüklenemedi: $_error', style: TextStyle(color: c.pricey))
          else if (items == null)
            const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator()))
          else if (items.isEmpty)
            const AdminEmpty(
              icon: Icons.inbox_outlined,
              title: 'Bu görünümde talep yok',
              message: 'Yeni talepler geldiğinde burada ve bildirimlerde görünür.',
            )
          else
            for (final item in items) _requestCard(context, item),
        ],
      ),
    );
  }

  Widget _requestCard(BuildContext context, Map<String, dynamic> item) {
    final c = AppColors.of(context);
    final id = item['id']?.toString() ?? '';
    final status = item['status']?.toString() ?? 'open';
    final busy = _busy == id;
    final created = DateTime.tryParse(item['createdAt']?.toString() ?? '');
    final email = item['email']?.toString() ?? '';
    final name = item['name']?.toString() ?? '';
    final carId = item['carId']?.toString();
    final tone = AdminTone.of(context);

    Widget action(String label, Color color, VoidCallback onPressed) => OutlinedButton(
          onPressed: busy ? null : onPressed,
          style: OutlinedButton.styleFrom(
            foregroundColor: color,
            side: BorderSide(color: color.withValues(alpha: 0.5)),
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          ),
          child: Text(label),
        );

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: c.surface2,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: c.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              AdminPill(item['typeLabel']?.toString() ?? 'Talep', color: c.muted),
              AdminPill(item['statusLabel']?.toString() ?? status, color: _statusColor(context, status)),
              if (item['fromAccount'] == true) AdminPill('Üye', color: c.fair),
            ],
          ),
          const SizedBox(height: 10),
          Text(item['subject']?.toString() ?? '', style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w700, height: 1.3)),
          const SizedBox(height: 4),
          Text(
            [
              if (created != null) turkeyDateTimeOf(created),
              name.isEmpty ? 'Ad yok' : name,
              email.isEmpty ? 'e-posta yok' : email,
            ].join(' · '),
            style: TextStyle(fontSize: 12, color: c.muted, height: 1.35),
          ),
          const SizedBox(height: 10),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: Theme.of(context).scaffoldBackgroundColor,
              borderRadius: BorderRadius.circular(10),
            ),
            child: Text(item['message']?.toString() ?? '', style: const TextStyle(fontSize: 13.5, height: 1.45)),
          ),
          if (carId != null && carId.isNotEmpty) ...[
            const SizedBox(height: 8),
            TextButton.icon(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => DetailScreen(carId: carId))),
              icon: const Icon(Icons.open_in_new, size: 16),
              label: Text('İlgili ilan: ${item['carTitle'] ?? '(silinmiş ilan)'}'),
            ),
          ],
          const SizedBox(height: 10),
          TextField(
            controller: _notes.putIfAbsent(id, () => TextEditingController(text: item['adminNote']?.toString() ?? '')),
            minLines: 2,
            maxLines: 5,
            maxLength: 1000,
            decoration: const InputDecoration(hintText: 'Dahili not (kullanıcıya gösterilmez)', counterText: ''),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              action('Notu kaydet', Theme.of(context).colorScheme.onSurface, () => _update(id, note: _notes[id]?.text ?? '')),
              if (status == 'open') action('İncelemeye al', tone.info, () => _update(id, status: 'in_review')),
              if (status == 'open' || status == 'in_review') ...[
                action('Çözüldü', tone.plus, () => _update(id, status: 'resolved')),
                action('Reddet', tone.minus, () => _update(id, status: 'rejected')),
              ],
              if (status == 'resolved' || status == 'rejected') action('Yeniden aç', adminAccentText(context), () => _update(id, status: 'open')),
            ],
          ),
        ],
      ),
    );
  }
}
