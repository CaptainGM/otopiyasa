import 'package:flutter/material.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/widgets/empty_state.dart';

/// CİHAZLARIM — web'deki profil sayfasındaki "Cihazlarım" bölümünün karşılığı.
/// Hesabın açık olduğu cihazlar listelenir; tanınmayan cihazın oturumu kapatılabilir.
class DevicesScreen extends StatefulWidget {
  const DevicesScreen({super.key});

  @override
  State<DevicesScreen> createState() => _DevicesScreenState();
}

class _DevicesScreenState extends State<DevicesScreen> {
  final _api = ApiService();
  late Future<List<Map<String, dynamic>>> _sessions = _api.fetchSessions();
  String? _revoking;

  void _reload() => setState(() => _sessions = _api.fetchSessions());

  Future<void> _revoke(Map<String, dynamic> session) async {
    final id = session['id'].toString();
    final current = session['current'] == true;
    if (current) {
      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Bu cihazdan çıkış'),
          content: const Text('Bu, şu an kullandığın cihaz. Çıkış yapmak istediğine emin misin?'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Vazgeç')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Çıkış yap')),
          ],
        ),
      );
      if (ok != true) return;
    }
    setState(() => _revoking = id);
    try {
      final wasCurrent = await _api.revokeSession(id);
      if (!mounted) return;
      if (wasCurrent) {
        // Kendi oturumunu kapattı: profile geri dön, oturum zaten temizlendi.
        Navigator.of(context).popUntil((route) => route.isFirst);
        return;
      }
      _reload();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
      );
    } finally {
      if (mounted) setState(() => _revoking = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Cihazlarım')),
      body: FutureBuilder<List<Map<String, dynamic>>>(
        future: _sessions,
        builder: (context, snapshot) {
          if (snapshot.connectionState != ConnectionState.done) {
            return const Center(child: CircularProgressIndicator());
          }
          if (snapshot.hasError) {
            return Center(
              child: SingleChildScrollView(
                child: EmptyState(
                  icon: Icons.cloud_off_outlined,
                  title: 'Cihazlar alınamadı',
                  message: snapshot.error.toString().replaceFirst('Exception: ', ''),
                  actionLabel: 'Tekrar dene',
                  actionIcon: Icons.refresh,
                  onAction: _reload,
                ),
              ),
            );
          }
          final sessions = snapshot.data ?? [];
          return ListView(
            padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + MediaQuery.paddingOf(context).bottom),
            children: [
              Text(
                'Hesabına giriş yapılmış cihazlar. Tanımadığın bir cihaz görürsen çıkış yaptırabilirsin.',
                style: TextStyle(fontSize: 13, height: 1.4, color: AppColors.of(context).muted),
              ),
              const SizedBox(height: 14),
              if (sessions.isEmpty)
                const EmptyState(
                  icon: Icons.devices_outlined,
                  title: 'Açık oturum yok',
                  message: 'Hesabına giriş yapılmış bir cihaz bulunamadı.',
                  compact: true,
                ),
              for (final s in sessions) _sessionCard(s),
            ],
          );
        },
      ),
    );
  }

  /// Adından cihaz türü: telefon, bilgisayar ya da bilinmeyen.
  IconData _deviceIcon(String label) {
    final l = label.toLowerCase();
    if (l.contains('mobil') || l.contains('android') || l.contains('iphone') || l.contains('ipad')) return Icons.smartphone;
    if (l.contains('windows') || l.contains('mac') || l.contains('linux')) return Icons.laptop_outlined;
    return Icons.devices_other;
  }

  Widget _sessionCard(Map<String, dynamic> s) {
    final c = AppColors.of(context);
    final label = s['deviceLabel']?.toString() ?? 'Bilinmeyen cihaz';
    final current = s['current'] == true;
    final seen = DateTime.tryParse(s['lastSeenAt']?.toString() ?? '');
    final tone = current ? c.cheap : c.muted;
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.fromLTRB(12, 12, 4, 12),
      decoration: BoxDecoration(
        color: Theme.of(context).cardTheme.color,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: current ? c.cheap.withValues(alpha: 0.45) : c.border),
      ),
      child: Row(
        children: [
          Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(color: tone.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(11)),
            child: Icon(_deviceIcon(label), size: 20, color: tone),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600)),
                const SizedBox(height: 2),
                if (current) Text('Bu cihaz', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: c.cheap)),
                if (seen != null)
                  Text('Son görülme: ${relativeTimeTr(seen)}', style: TextStyle(fontSize: 12.5, color: c.muted)),
              ],
            ),
          ),
          if (_revoking == s['id'].toString())
            const Padding(
              padding: EdgeInsets.symmetric(horizontal: 14),
              child: SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)),
            )
          else
            TextButton(onPressed: () => _revoke(s), child: Text('Çıkış yap', style: TextStyle(fontSize: 13, color: c.pricey))),
        ],
      ),
    );
  }
}
