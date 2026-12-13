import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:otopiyasa/screens/favorites_screen.dart';
import 'package:otopiyasa/widgets/listing_image.dart';
import 'package:otopiyasa/screens/offers_screen.dart';
import 'package:otopiyasa/screens/my_listings_screen.dart';
import 'package:otopiyasa/screens/notifications_screen.dart';
import 'package:otopiyasa/screens/profile_screen.dart';
import 'package:otopiyasa/screens/predict_screen.dart';
import 'package:otopiyasa/screens/assistant_screen.dart';
import 'package:otopiyasa/screens/sell_screen.dart';
import 'package:otopiyasa/screens/map_screen.dart';
import 'package:otopiyasa/screens/compare_screen.dart';
import 'package:otopiyasa/screens/analytics_screen.dart';
import 'package:otopiyasa/screens/nearby_screen.dart';
import 'package:otopiyasa/screens/main_shell.dart';
import 'package:otopiyasa/screens/login_screen.dart';
import 'package:otopiyasa/screens/detail_screen.dart';
import 'package:otopiyasa/screens/radar_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/services/data_saver.dart';
import 'package:otopiyasa/services/notification_service.dart';
import 'package:otopiyasa/services/push_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/screens/google_login_return_screen.dart';
import 'package:otopiyasa/screens/email_link_screens.dart';
import 'package:otopiyasa/screens/offer_thread_screen.dart';
import 'package:otopiyasa/utils/deep_link.dart';
import 'package:otopiyasa/utils/google_login_link.dart';
import 'package:otopiyasa/widgets/session_gate.dart';

/// Bildirime dokunulduğunda (FCM ya da yerel yoklama) ilanı açabilmek için:
/// servisler Navigator'a doğrudan erişemez, bu anahtar üzerinden gidilir.
final GlobalKey<NavigatorState> _navigatorKey = GlobalKey<NavigatorState>();

/// Aynı ilanın çok kısa süre içinde iki kez açılmasını engeller.
///
/// İki ayrı yol aynı dokunuşu bildirebiliyor: FCM'in `onMessageOpenedApp` akışı ile
/// `getInitialMessage()` (uygulama tamamen kapalıyken açılan bildirim) aynı mesajı verebilir;
/// ayrıca yerel bildirimin dokunma geri çağrısı uygulama öne gelirken tekrar tetiklenebilir.
/// Bu olmadan kullanıcı aynı ilanı üst üste iki kez açılmış görüyordu.
final Map<String, int> _recentlyOpened = {};
const _duplicateOpenWindowMs = 2000;

/// Bir web bağlantısının uygulamada açacağı ekran (App Link, bildirim dokunuşu): `/cars/<id>` → ilan, `/offers[/<id>]` →
/// teklifler / teklif sohbeti, `/radar[?r=<id>]` → radar, `/verify-email` → e-posta doğrulama, `/reset-password` → şifre
/// sıfırlama. Tanınmayan bağlantıda null. Eski yerel bildirimlerin yükü yalnızca ilan kimliğiydi; carIdFromDeepLink onu da çözer.
/// Teklif ve radar ekranları oturum ister: bağlantıyla soğuk açılışta oturum geri yüklenene kadar SessionGate bekletir.
Widget? _screenForLink(String? link) {
  final carId = carIdFromDeepLink(link);
  if (carId != null) return DetailScreen(carId: carId);
  final offerId = offerIdFromDeepLink(link);
  if (offerId != null) {
    return SessionGate(
      title: 'Teklifler',
      builder: (_) => offerId.isEmpty ? const OffersScreen() : OfferThreadScreen(offerId: offerId),
    );
  }
  final radarId = radarIdFromDeepLink(link);
  if (radarId != null) {
    // Radar ekranı girişsiz durumu kendisi gösterir; yalnızca oturumun geri gelmesi beklenir.
    return SessionGate(title: 'Radar', requireLogin: false, builder: (_) => RadarScreen(focusId: radarId));
  }
  final verify = verifyEmailFromDeepLink(link);
  if (verify != null) return VerifyEmailLinkScreen(link: verify);
  final reset = resetPasswordFromDeepLink(link);
  if (reset != null) return ResetPasswordLinkScreen(link: reset);
  return null;
}

/// Bildirimin bağlantısını açar (aynı bağlantı kısa süre içinde tekrar gelirse yok sayılır). Eskiden yalnızca ilan ve radar
/// açılıyordu: "yeni teklif" bildirimine dokununca uygulama açılıyor ama teklife gitmiyordu.
void _openLink(String link) {
  final navigator = _navigatorKey.currentState;
  if (navigator == null) return;
  final screen = _screenForLink(link);
  if (screen == null) return;
  // Aynı ilan "/cars/<id>" ya da yalnız kimlik olarak gelebilir: ilanlarda anahtar kimliktir.
  final key = carIdFromDeepLink(link) ?? link.trim();
  final now = DateTime.now().millisecondsSinceEpoch;
  final last = _recentlyOpened[key];
  if (last != null && now - last < _duplicateOpenWindowMs) return;
  _recentlyOpened[key] = now;
  // Sözlük sınırsız büyümesin: yalnızca son 32 bağlantı izlenir.
  if (_recentlyOpened.length > 32) {
    final oldest = _recentlyOpened.entries.reduce((a, b) => a.value <= b.value ? a : b);
    _recentlyOpened.remove(oldest.key);
  }
  navigator.push(MaterialPageRoute(builder: (_) => screen));
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Optimize image cache for smooth list scrolling and avoid re-downloading images
  PaintingBinding.instance.imageCache.maximumSizeBytes = 256 << 20; // 256 MB
  PaintingBinding.instance.imageCache.maximumSize = 2000; // 2000 images
  // These are local-only setup tasks. Do them before first paint, but keep all
  // network and notification work out of the critical startup path.
  await Future.wait([
    initializeDateFormatting('tr_TR'),
    themeController.load(),
    DataSaver.instance.init(),
  ]);
  runApp(const OtoPiyasaApp());
  unawaited(_initializeSessionAndNotifications());
  unawaited(trimListingImageCache());
}

Future<void> _initializeSessionAndNotifications() async {
  try {
    await ApiService().restoreSession();
  } catch (error) {
    // Secure storage or network failure must not keep the app from opening.
    debugPrint('Oturum geri yüklenemedi: $error');
  }
  // Bildirimler oturum açıkken başlar: uygulama açılışında ya da sonradan giriş yapılınca. Eskiden yalnızca açılışta
  // bakılıyordu; çıkışlı açılıp sonra giriş yapan telefon, uygulama yeniden başlatılana kadar push jetonu kaydetmiyordu.
  ApiService().authRevision.addListener(() {
    if (ApiService().isLoggedIn) unawaited(_startNotifications());
  });
  if (ApiService().isLoggedIn) await _startNotifications();
}

Future<void> _startNotifications() async {
  try {
    await NotificationService.instance.init();
    // Yoklama kanalıyla gelen bildirime dokunmak da ilanı / radarı açsın.
    NotificationService.instance.onOpenLink = _openLink;
    NotificationService.instance.startPolling();
  } catch (error) {
    debugPrint('Bildirimler başlatılamadı: $error');
  }

  try {
    await PushService.instance.init();
    // FCM kanalı: uygulama açıkken/arkada plandayken gelen bildirime dokunma.
    PushService.instance.onOpenLink = _openLink;
    // Uygulama tamamen kapalıyken gelen bildirime dokunulup açıldıysa bağlantı
    // init sırasında saklanmıştı; burada açılır.
    final pending = PushService.instance.consumePendingLink();
    if (pending != null) _openLink(pending);
  } catch (error) {
    debugPrint('Push bildirimleri başlatılamadı: $error');
  }
}

class OtoPiyasaApp extends StatelessWidget {
  const OtoPiyasaApp({super.key});

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<ThemeMode>(
      valueListenable: themeController,
      builder: (context, mode, _) => MaterialApp(
        title: 'OtoPiyasa',
        debugShowCheckedModeBanner: false,
        navigatorKey: _navigatorKey,
        theme: AppTheme.light,
        darkTheme: AppTheme.dark,
        themeMode: mode,
        // Uygulama yalnız Türkçe: takvim, "Kopyala/Yapıştır" menüsü ve ekran okuyucu etiketleri de Türkçe olsun.
        locale: const Locale('tr', 'TR'),
        supportedLocales: const [Locale('tr', 'TR')],
        localizationsDelegates: GlobalMaterialLocalizations.delegates,
        home: const MainShell(),
        onGenerateRoute: (settings) {
          // Google ile girişin dönüşü (https://otopiyasa.app/mobil-giris?code=...): bilet oturuma çevrilir.
          final googleLink = parseGoogleLoginLink(settings.name);
          if (googleLink != null) {
            return MaterialPageRoute(
              builder: (_) => GoogleLoginReturnScreen(link: googleLink),
              settings: settings,
            );
          }
          // İlan, teklif, radar ve e-posta bağlantıları (https://otopiyasa.app/... ve otopiyasa://cars/<id>); bildirim
          // dokunuşu da aynı eşlemeyi kullanır. "/offers" ve "/radar" bu yüzden aşağıdaki sabit rota tablosunda değil:
          // bağlantıyla soğuk açılışta oturum beklenmeden kurulup "giriş yap"/hata gösteriyorlardı.
          final screen = _screenForLink(settings.name);
          if (screen != null) return MaterialPageRoute(builder: (_) => screen, settings: settings);
          return null;
        },
        routes: {
          '/login': (_) => const LoginScreen(),
          '/favorites': (_) => const FavoritesScreen(),
          '/listings': (_) => const MyListingsScreen(),
          '/sell': (_) => const SellScreen(),
          '/notifications': (_) => const NotificationsScreen(),
          '/profile': (_) => const ProfileScreen(),
          '/predict': (_) => const PredictScreen(),
          '/assistant': (_) => const AssistantScreen(),
          '/map': (_) => const MapScreen(),
          '/nearby': (_) => const NearbyScreen(),
          '/compare': (_) => const CompareScreen(),
          '/analytics': (_) => const AnalyticsScreen(),
        },
      ),
    );
  }
}
