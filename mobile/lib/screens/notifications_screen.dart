import 'package:flutter/material.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/models/account.dart';
import 'package:otopiyasa/screens/detail_screen.dart';
import 'package:otopiyasa/screens/offer_thread_screen.dart';
import 'package:otopiyasa/screens/radar_screen.dart';
import 'package:otopiyasa/utils/deep_link.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/widgets/empty_state.dart';

/// BİLDİRİMLER — web'deki zil simgesinin mobil karşılığı.
///
/// Ekran açıldığında hepsi okundu işaretlenir (web de böyle yapıyor).
/// Bildirimin `link` alanı web yolu ("/offers/123", "/cars/456") olduğu için
/// mobilde ilgili ekrana çevriliyor.
class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  final _api = ApiService();
  late Future<List<AppNotification>> _future;

  @override
  void initState() {
    super.initState();
    _future = _load();
  }

  Future<List<AppNotification>> _load() async {
    final items = await _api.fetchNotifications();
    // Görüldü say: rozet sıfırlansın.
    _api.markNotificationsRead().catchError((_) {});
    return items;
  }

  /// "/offers/123" → teklif kanalı, "/cars/456" veya "http.../cars/456" → ilan detayı.
  void _open(AppNotification n) {
    if (n.link.isEmpty) return;
    // Radar: birden çok eşleşmede "/radar?r=<id>" gelir, o radarın eşleşmeleri açılır.
    final radarId = radarIdFromDeepLink(n.link);
    if (radarId != null) {
      Navigator.of(context).push(MaterialPageRoute(builder: (_) => RadarScreen(focusId: radarId)));
      return;
    }
    Uri? uri;
    try {
      uri = Uri.parse(n.link);
    } catch (_) {}

    final path = (uri != null && uri.path.isNotEmpty) ? uri.path : n.link;
    final parts = path.split('/').where((p) => p.isNotEmpty).toList();
    final carIdx = parts.indexOf('cars');
    final offerIdx = parts.indexOf('offers');

    if (offerIdx != -1 && offerIdx + 1 < parts.length) {
      Navigator.of(context).push(
        MaterialPageRoute(builder: (_) => OfferThreadScreen(offerId: parts[offerIdx + 1])),
      );
    } else if (carIdx != -1 && carIdx + 1 < parts.length) {
      Navigator.of(context).push(
        MaterialPageRoute(builder: (_) => DetailScreen(carId: parts[carIdx + 1])),
      );
    }
  }

  IconData _iconFor(String type) => switch (type) {
        'offer' => Icons.local_offer_outlined,
        'question' => Icons.help_outline,
        'business' => Icons.storefront_outlined,
        'radar' => Icons.radar,
        _ => Icons.campaign_outlined,
      };

  Future<void> _clear() async {
    try {
      await _api.clearNotifications();
    } catch (_) {
      // Sessizce yoksay: liste hâlâ eskisi gibi görünür, kullanıcı yeniden deneyebilir.
    }
    if (mounted) setState(() => _future = Future.value(<AppNotification>[]));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Bildirimler'),
        actions: [
          FutureBuilder<List<AppNotification>>(
            future: _future,
            builder: (context, snapshot) {
              if ((snapshot.data ?? const []).isEmpty) return const SizedBox.shrink();
              return TextButton(onPressed: _clear, child: const Text('Temizle'));
            },
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: () async => setState(() => _future = _load()),
        child: FutureBuilder<List<AppNotification>>(
          future: _future,
          builder: (context, snapshot) {
            if (snapshot.connectionState == ConnectionState.waiting) {
              return const Center(child: CircularProgressIndicator());
            }
            if (snapshot.hasError) {
              return _scrollable(EmptyState(
                icon: Icons.cloud_off_outlined,
                title: 'Bildirimler alınamadı',
                message: snapshot.error.toString().replaceFirst('Exception: ', ''),
                actionLabel: 'Tekrar dene',
                actionIcon: Icons.refresh,
                onAction: () => setState(() => _future = _load()),
              ));
            }
            final items = snapshot.data ?? [];
            if (items.isEmpty) {
              return _scrollable(const EmptyState(
                icon: Icons.notifications_none,
                title: 'Henüz bildirimin yok',
                message: 'Favorindeki aracın fiyatı düşünce, radarına uyan bir ilan çıkınca ya da sana teklif gelince burada görünür.',
              ));
            }

            return ListView.separated(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
              itemCount: items.length,
              separatorBuilder: (_, _) => const SizedBox(height: 8),
              itemBuilder: (context, i) => _tile(items[i]),
            );
          },
        ),
      ),
    );
  }

  /// Okunmamış bildirim renkli simge, kalın başlık ve noktayla ayrılır; sağ altta ne kadar önce geldiği yazar.
  Widget _tile(AppNotification n) {
    final c = AppColors.of(context);
    final tone = n.read ? c.muted : c.accentText;
    final created = n.createdAt;
    return Material(
      color: Theme.of(context).cardTheme.color,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: BorderSide(color: n.read ? c.border : c.accentText.withValues(alpha: 0.35)),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: n.link.isEmpty ? null : () => _open(n),
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(color: tone.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(11)),
                child: Icon(_iconFor(n.type), size: 20, color: tone),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(n.title, style: TextStyle(fontSize: 14.5, fontWeight: n.read ? FontWeight.w500 : FontWeight.w700)),
                    if (n.body.isNotEmpty) ...[
                      const SizedBox(height: 2),
                      Text(n.body, style: TextStyle(fontSize: 13, height: 1.4, color: c.muted)),
                    ],
                    if (created != null) ...[
                      const SizedBox(height: 6),
                      Text(relativeTimeTr(created), style: TextStyle(fontSize: 12, color: c.faint)),
                    ],
                  ],
                ),
              ),
              if (!n.read)
                Container(
                  width: 8,
                  height: 8,
                  margin: const EdgeInsets.only(top: 6, left: 8),
                  decoration: BoxDecoration(shape: BoxShape.circle, color: c.accentText),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _scrollable(Widget child) => ListView(physics: const AlwaysScrollableScrollPhysics(), children: [child]);
}
