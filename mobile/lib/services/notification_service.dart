import 'dart:async';
import 'package:flutter/widgets.dart';

import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// BİLDİRİM SERVİSİ.
///
/// KAPSAM: Uygulama AÇIKKEN ya da arka plandayken sunucu düzenli aralıkla yoklanır ve
/// yeni okunmamış bildirim varsa telefonda bildirim gösterilir. Uygulama TAMAMEN
/// KAPALIYKEN bildirim [PushService] (FCM) tarafından getirilir; iki kanal da aynı
/// yerel bildirim kanalını kullanır.
///
/// Bu yaklaşım pil dostu olsun diye 60 saniyede bir yokluyor. Telefonda gösterilen son
/// bildirimin kimliği cihazda saklanır; yalnızca ondan sonra gelenler gösterilir. Eskiden
/// sayaç yalnızca bellekteydi ve uygulama her açıldığında son okunmamış bildirim yeniden düşüyordu.
class NotificationService {
  NotificationService._();
  static final NotificationService instance = NotificationService._();

  final _plugin = FlutterLocalNotificationsPlugin();
  final _api = ApiService();

  Timer? _timer;
  bool _ready = false;
  static const _shownKey = 'last_shown_notification_id';
  String? _lastShownId;

  /// Bildirime dokunulduğunda ilgili ekranı (ilan, radar eşleşmeleri) açmak için main.dart tarafından bağlanır.
  /// Bildirimin web yolunu (`/cars/<id>`, `/radar?r=<id>`) alır.
  void Function(String link)? onOpenLink;

  /// Yeni okunmamış bildirim sayısı değiştiğinde tetiklenir (rozet için).
  final unreadStream = StreamController<int>.broadcast();

  Future<void> init() async {
    if (_ready) return;
    const android = AndroidInitializationSettings('@mipmap/ic_launcher');
    const settings = InitializationSettings(android: android);
    // Bildirime dokunulduğunda çalışır. İlan kimliği bildirim yükünde taşınır.
    await _plugin.initialize(
      settings: settings,
      onDidReceiveNotificationResponse: _onTap,
    );

    // Android 13+ bildirim izni çalışma anında istenir.
    await _plugin
        .resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin
        >()
        ?.requestNotificationsPermission();

    _ready = true;
  }

  /// Girişten sonra çağrılır; çıkışta [stop] ile durdurulur.
  void startPolling() {
    _timer?.cancel();
    // 5 dk: her girişli uygulama örneği sunucu fonksiyonunu dakikada bir çağırmasın (işlemci kotası); açılışta yine hemen kontrol edilir.
    _timer = Timer.periodic(const Duration(minutes: 5), (_) => _check());
    _check();
  }

  void stop() {
    _timer?.cancel();
    _timer = null;
    _lastShownId = null;
  }

  Future<void> _check() async {
    if (!_api.isLoggedIn) return;
    // Arka planda yoklama yapılmaz (anlık bildirimleri FCM getirir); uygulamaya dönülünce zamanlayıcı devam eder.
    if (WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed) {
      return;
    }
    try {
      final items = await _api.fetchNotifications();
      final unread = items.where((n) => !n.read).toList();
      unreadStream.add(unread.length);

      if (unread.isEmpty) return;
      final prefs = await SharedPreferences.getInstance();
      // FCM'in arka plan işleyicisi (ayrı isolate) telefona düşen bildirimin kimliğini diske yazar; yeniden okunmazsa
      // uygulamaya dönülünce aynı bildirim yoklamadan ikinci kez gösterilirdi.
      await prefs.reload();
      _lastShownId = prefs.getString(_shownKey) ?? _lastShownId;
      final latest = unread.first;
      if (latest.id == _lastShownId) return;
      // İlk kurulumda (hiç kayıt yokken) birikmiş eski bildirimler telefona düşürülmez.
      // Bağlantı da taşınır: eskiden yoklamayla gelen bildirime dokununca uygulama açılıyor ama ilana gitmiyordu.
      if (_lastShownId != null) await _show(latest.title, latest.body, link: latest.link);
      _lastShownId = latest.id;
      await prefs.setString(_shownKey, latest.id);
    } catch (_) {
      // Ağ hatası sessizce geçilir; bir sonraki yoklamada tekrar denenir.
    }
  }

  Future<void> _show(String title, String body, {String? link}) async {
    if (!_ready) await init();
    const details = NotificationDetails(
      android: AndroidNotificationDetails(
        'otopiyasa_general',
        'OtoPiyasa bildirimleri',
        channelDescription: 'Radar, teklif, soru ve ilan durumu bildirimleri',
        importance: Importance.high,
        priority: Priority.high,
      ),
    );
    await _plugin.show(
      id: DateTime.now().millisecondsSinceEpoch ~/ 1000,
      title: title,
      body: body,
      notificationDetails: details,
      // Dokunulduğunda açılacak web yolunu taşır (aşağıdaki _onTap okur). Eski sürümlerde yalnızca ilan kimliğiydi;
      // main.dart ikisini de çözer.
      payload: link,
    );
  }

  void _onTap(NotificationResponse response) {
    final link = response.payload;
    if (link == null || link.isEmpty) return;
    onOpenLink?.call(link);
  }

  /// PushService'in (FCM ön plan mesajları) aynı bildirim kanalını kullanması
  /// için dışa açık — iki ayrı bildirim gösterim yolu olmasın diye.
  Future<void> showRaw(String title, String body, {String? link}) =>
      _show(title, body, link: link);

  /// Bildirim kimlikleri MongoDB ObjectId: ilk 8 onaltılık hane oluşturma zamanı, metin karşılaştırması zaman sırasını verir.
  /// Yalnızca daha yeni kimlik yazılır; sayaç hiçbir yoldan geriye gitmez.
  static bool isNewerId(String candidate, String? current) =>
      current == null || current.isEmpty || candidate.compareTo(current) > 0;

  /// FCM ile gösterilen bildirimin kimliği: yoklama aynı bildirimi ikinci kez göstermesin.
  Future<void> markShown(String? notificationId) async {
    if (notificationId == null || notificationId.isEmpty) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      final current = prefs.getString(_shownKey) ?? _lastShownId;
      if (!isNewerId(notificationId, current)) return;
      _lastShownId = notificationId;
      await prefs.setString(_shownKey, notificationId);
    } catch (_) {}
  }

  /// Arka plan isolate'inden (FCM işleyicisi) çağrılır: servis örneği olmadan yalnızca diske yazar.
  static Future<void> markShownInBackground(String? notificationId) async {
    if (notificationId == null || notificationId.isEmpty) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.reload();
      if (!isNewerId(notificationId, prefs.getString(_shownKey))) return;
      await prefs.setString(_shownKey, notificationId);
    } catch (_) {}
  }
}
