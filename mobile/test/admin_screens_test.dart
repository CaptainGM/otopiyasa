import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:otopiyasa/screens/admin/admin_business_page.dart';
import 'package:otopiyasa/screens/admin/admin_comments_page.dart';
import 'package:otopiyasa/screens/admin/admin_daily_page.dart';
import 'package:otopiyasa/screens/admin/admin_listings_page.dart';
import 'package:otopiyasa/screens/admin/admin_motor_page.dart';
import 'package:otopiyasa/screens/admin/admin_oldest_page.dart';
import 'package:otopiyasa/screens/admin/admin_rare_models_page.dart';
import 'package:otopiyasa/screens/admin/admin_reports_page.dart';
import 'package:otopiyasa/screens/admin/admin_scrape_page.dart';
import 'package:otopiyasa/screens/admin/admin_system_page.dart';
import 'package:otopiyasa/screens/admin/admin_traffic_page.dart';
import 'package:otopiyasa/screens/admin/admin_unverified_page.dart';
import 'package:otopiyasa/screens/admin/admin_users_page.dart';
import 'package:otopiyasa/screens/admin/admin_watcher_page.dart';
import 'package:otopiyasa/screens/admin_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/turkey_date.dart';
import 'package:otopiyasa/widgets/admin/admin_activity_chart.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Yönetim ekranları: her bölüm 320 dp'de (en dar telefon) uzun metin ve büyük sayılarla taşmadan çizilir, sunucu hata
/// verince mesajı gösterir; karar düğmeleri doğru isteği atar. Veriler uydurmadır, ağa çıkılmaz.

const _long = 'Volkswagen Passat Variant 1.6 TDI BlueMotion Comfortline Panoramik Tavanlı Hatasız';
final _now = DateTime.now().toUtc();
String _ago(Duration d) => _now.subtract(d).toIso8601String();

Map<String, dynamic> _car(int i, {String source = 'otomerkezi'}) => {
      '_id': 'car$i',
      'title': '$_long $i',
      'brand': 'Volkswagen',
      'model': 'Passat',
      'year': 2021,
      'price': 12450000,
      'city': 'Afyonkarahisar',
      'imageUrl': '',
      'sourceSite': source,
      'source': source,
      'status': 'active',
      'createdAt': _ago(const Duration(days: 40)),
      'updatedAt': _ago(const Duration(hours: 5)),
      'lastVerifiedAt': _ago(const Duration(days: 9)),
    };

Map<String, dynamic> _delta(int added, int removed, int updated) => {'added': added, 'removed': removed, 'updated': updated};

Map<String, dynamic> _summary(int daysAgo) => {
      'date': turkeyDaysAgo(daysAgo),
      'rows': [
        for (final source in adminSourceKeys)
          {'source': source, 'active': 35120, 'watcher': _delta(1420, 1560, 1700), 'daemon': _delta(34, 26, 120), 'manual': _delta(0, 0, 0), 'total': _delta(1454, 1586, 1820)},
      ],
      'totals': {'watcher': _delta(11420, 12560, 13700), 'daemon': _delta(34, 26, 120), 'manual': _delta(0, 0, 0), 'total': _delta(11454, 12586, 13820)},
      'unattributedManual': _delta(12, 0, 4),
      'watcherChecked': 14200,
      'watcherArchived': 560,
      'watcherActiveSeconds': 80000,
    };

Map<String, dynamic> _watcherDay(int daysAgo) => {
      'dateStr': turkeyDaysAgo(daysAgo),
      'checked': 14200,
      'alive': 13600,
      'archived': 560,
      'blocked': 12,
      'uncertain': 30,
      'activeSeconds': 80000,
      'pausedMinutes': 60,
      'inserted': 420,
      'listPages': 160,
      'listMatched': 2600,
      'listCorrected': 40,
    };

Map<String, dynamic> _visitor(int i) => {
      '_id': 'v$i',
      'ip': '2001:db8:85a3:0:0:8a2e:370:733$i',
      'country': i.isEven ? 'TR' : 'US',
      'countryName': i.isEven ? 'Türkiye' : 'Amerika Birleşik Devletleri',
      'flag': '',
      'city': 'Afyonkarahisar',
      'path': i == 0 ? '/' : '/cars/6a6f5ad50b4ef4b0cb248f2b-volkswagen-passat-variant',
      'device': 'mobile',
      'browser': 'Chrome Mobile',
      'os': 'Android',
      'referrer': 'https://www.google.com/search?q=ornek',
      'isRegistered': i == 1,
      'userName': i == 1 ? 'Uzun İsimli Örnek Kullanıcı Deneme' : '',
      'isBot': i == 2,
      'botName': i == 2 ? 'Googlebot' : '',
      'createdAt': _ago(Duration(minutes: i * 3)),
    };

Object _answer(http.Request request) {
  final query = request.url.queryParameters;
  final path = request.url.path;
  if (path.endsWith('/vehicles')) {
    return {
      'vehicles': [
        for (var i = 0; i < 30; i++) {..._car(i), 'action': ['inserted', 'updated', 'deleted'][i % 3], 'reason': i % 3 == 2 ? 'Kaynakta kaldırılmış' : null},
      ],
    };
  }
  return switch (path) {
    '/api/admin/overview' => {
        'stats': {'active': 40190, 'archived': 161240, 'users': 1042, 'subscriptions': 19, 'comments': 3, 'unverified': 12214},
        'pending': {'reports': 12, 'requests': 2, 'listings': 1, 'business': 1},
        'audit': [
          for (var i = 0; i < 6; i++)
            {'id': 'a$i', 'action': i.isEven ? 'listing_rejected' : 'user_muted', 'targetLabel': _long, 'targetId': i.isEven ? 'car$i' : '', 'reason': 'Fotoğraflar araca ait değil.', 'actor': 'Örnek Yönetici', 'createdAt': _ago(Duration(hours: i * 9))},
        ],
      },
    '/api/admin/daemon-stats' => {
        'activeCount': 140190,
        'archivedCount': 161240,
        'activeBySource': {for (final source in adminSourceKeys) source: 35120},
        'syncStates': [
          for (final source in adminSourceKeys)
            {'source': source, 'lastRunAt': _ago(const Duration(hours: 3)), 'lastStatus': source == 'dod' ? 'incomplete' : 'ok', 'lastMessage': '3 sayfa okunamadı', 'seen': 1180, 'updated': 1260, 'reactivated': 106, 'archived': 114, 'markedMissing': 108},
        ],
        'daemon': {'isOnline': true, 'heartbeatAgeSec': 24, 'host': 'oracle-vm-frankfurt-ornek-sunucu', 'currentPhase': 'Otomerkezi envanter senkronu (sayfa 12/49)', 'cycle': 18430, 'memoryMb': 1312, 'lastHeartbeat': _ago(const Duration(seconds: 24)), 'status': 'online', 'command': 'run', 'mode': 'hybrid', 'recentLogs': [for (var i = 0; i < 20; i++) '[14:02:$i] satır $i ⚠️ Otomerkezi 429 yanıtı, 60 sn bekleniyor']},
        'today': {'date': turkeyToday(), 'scanned': 121840, 'inserted': 1247, 'updated': 13860, 'deleted': 1031, 'bySource': {for (final source in adminSourceKeys) source: {'scanned': 5000, 'inserted': 1112, 'updated': 1190, 'deleted': 1109}}},
        'hourly': [
          for (var h = 0; h < 12; h++)
            {'dateStr': turkeyToday(), 'hour': h, 'hourRange': '${'$h'.padLeft(2, '0')}:00 - ${'${h + 1}'.padLeft(2, '0')}:00', 'scanned': 11416, 'inserted': 1106, 'updated': 1164, 'deleted': 1115, 'bySource': {'otokoc': {'scanned': 400, 'inserted': 5}}},
        ],
      },
    '/api/admin/daily-summary' => query.containsKey('range') ? {'days': [for (var i = 0; i < 14; i++) _summary(i)], 'hasData': true} : _summary(0),
    '/api/admin/health' => {
        'issues': [
          {'severity': 'critical', 'title': '🛑 Sunucu motoru durdu', 'detail': 'Son sinyal 3 saat önce; kurumsal kaynaklar taranmıyor.'},
          {'severity': 'warning', 'title': 'Bekçi yavaşladı', 'detail': 'Saatte 40 kontrol.'},
        ],
        'checkedAt': _ago(const Duration(minutes: 1)),
      },
    '/api/admin/feature-status' => {
        'results': [
          for (final (i, group) in ['Veri toplama', 'Bildirimler', 'Site özellikleri', 'Hesap', 'Denetim', 'Yeni bir grup'].indexed)
            {'key': 'k$i', 'label': 'Fotoğraftan hasar analizi', 'group': group, 'ok': i != 2, 'detail': 'Günlük kota doldu; gece yarısından sonra yenilenir', 'ai': i == 2},
        ],
        'checkedAt': _ago(const Duration(minutes: 1)),
      },
    '/api/admin/home-watcher' when query.containsKey('hour') => {'items': [for (var i = 0; i < 3; i++) {..._car(i), 'removedReason': 'Kaynakta kaldırılmış'}]},
    '/api/admin/home-watcher' when query.containsKey('date') => {
        'hours': [for (var h = 0; h < 24; h++) {'hour': h, 'hourRange': '$h', 'checked': h < 8 ? 0 : 900, 'alive': 500, 'archived': 40, 'inserted': 30, 'activeSeconds': 3200}],
      },
    '/api/admin/home-watcher' => {
        'watcher': {'state': 'offline', 'label': 'Kapalı (bilgisayar kapalı ya da uykuda olabilir)', 'phase': 'Aktif ilanlar doğrulanıyor', 'host': 'ev-bilgisayari-uzun-adli', 'gapSeconds': 4.2, 'pausedUntil': null, 'lastHeartbeat': _ago(const Duration(hours: 2)), 'heartbeatAgeSec': 7200, 'startedAt': _ago(const Duration(hours: 5)), 'recentLogs': ['[13:58:02] ✅ İlan yayında']},
        'today': _watcherDay(0),
        'days': [for (var i = 0; i < 14; i++) _watcherDay(i)],
        'queue': {'active': 35120, 'neverVerified': 12214, 'verifiedLast24h': 11830, 'gearVerified': 33790, 'estimate': {'perActiveHour': 540, 'activeHoursNeeded': 23}},
      },
    '/api/admin/traffic' when query.containsKey('ip') => {'ip': query['ip'], 'visits': [for (var i = 0; i < 4; i++) _visitor(i)], 'totalActions': 4},
    '/api/admin/traffic' => {
        'totalVisits': 122297,
        'uniqueIps': 18641,
        'onlineCount': 1107,
        'countryCount': 16,
        'userBreakdown': {'registered': 13312, 'guest': 101470, 'bot': 11515},
        'countries': [for (var i = 0; i < 8; i++) {'country': 'US', 'countryName': 'Amerika Birleşik Devletleri', 'flag': '', 'count': 101840, 'uniqueIps': 11210, 'percentage': 83}],
        'deviceMap': {'mobile': 101480, 'desktop': 11702, 'tablet': 115, 'bot': 9000},
        'topPages': [for (var i = 0; i < 8; i++) {'path': i == 0 ? '/' : '/cars/6a6f5ad50b4ef4b0cb248f2b', 'count': 16200 - i}],
        'recentVisitors': [for (var i = 0; i < 30; i++) _visitor(i)],
      },
    '/api/admin/rare-models' => {
        'page': 1,
        'pages': 6,
        'total': 118,
        'rows': [for (var i = 0; i < 4; i++) {'brand': 'Mercedes-Benz', 'model': 'CLA Shooting Brake 180 d AMG', 'count': i * 3, 'sourceCount': i == 1 ? null : 1240, 'note': 'Kaynakta var, sitede eksik'}],
        'counts': {'missing': 118, 'all': 11460},
        'updatedAt': _ago(const Duration(hours: 2)),
        'catalogAt': _ago(const Duration(days: 3)),
      },
    '/api/admin/users' => {
        'total': query['q'] == 'yok' ? 0 : 1042,
        'admins': 1,
        'users': query['q'] == 'yok'
            ? <Object>[]
            : [
                for (var i = 0; i < 5; i++)
                  {'id': 'u$i', 'name': 'Uzun İsimli Örnek Kullanıcı Deneme', 'email': 'uzun.adresli.ornek.kullanici$i@example.com', 'role': i == 0 ? 'admin' : 'user', 'emailVerified': i != 2, 'business': i == 3 ? {'name': 'Örnek', 'status': 'pending'} : null, 'favorites': 1200, 'avatarType': i == 4 ? 'photo' : null, 'createdAt': _ago(Duration(days: i * 30))},
              ],
      },
    '/api/admin/listings' => {
        'counts': {'all': 40190, 'user': 1206, 'pending': 12, 'rejected': 11},
        'cars': [
          for (final (i, state) in ['pending', 'rejected', 'approved'].indexed)
            {..._car(i, source: 'user'), 'moderationStatus': state, 'rejectionReason': 'Fotoğraflar araca ait değil.', 'viewCount': 1200, 'owner': {'name': 'Uzun İsimli Örnek Kullanıcı Deneme', 'email': 'uzun.adresli.ornek.kullanici@example.com', 'phone': ''}},
          {..._car(9), 'viewCount': 3},
        ],
      },
    '/api/admin/listings/oldest' => {'cars': [for (var i = 0; i < 8; i++) _car(i)], 'pagination': {'page': 1, 'limit': 25, 'total': 40190, 'totalPages': 1608}},
    '/api/admin/unverified' => {'items': [for (var i = 0; i < 4; i++) {..._car(i), 'statusText': '⏳ Henüz denenmedi'}], 'total': 12214, 'page': 1, 'totalPages': 611},
    '/api/admin/requests' => {
        'items': [
          for (final status in ['open', 'in_review', 'resolved'])
            {'id': 'r$status', 'typeLabel': 'Kişisel veri talebi (KVKK)', 'subject': 'Haritada il seçince ilçeler açılmıyor', 'message': 'Örnek talep metni. ' * 8, 'email': 'uzun.adresli.ornek.kullanici@example.com', 'name': 'Örnek Kullanıcı', 'fromAccount': true, 'carId': 'car1', 'carTitle': _long, 'status': status, 'statusLabel': 'İncelemede', 'adminNote': 'Eski not', 'createdAt': _ago(const Duration(days: 1))},
        ],
      },
    '/api/admin/reports' => {
        'items': [
          {'_id': 'p1', 'reason': 'kufur-hakaret', 'note': 'Örnek şikayet notu.', 'car': _car(1), 'reporter': {'name': 'Örnek Kullanıcı'}, 'reportedUser': {'_id': 'u9', 'name': 'Uzun İsimli Örnek Kullanıcı Deneme', 'muteCount': 2}, 'chatSnapshot': 'Örnek sohbet satırı', 'createdAt': _ago(const Duration(days: 1))},
          {'_id': 'p2', 'reason': 'satildi', 'note': '', 'car': null, 'reporter': null, 'reportedUser': null, 'chatSnapshot': null, 'createdAt': _ago(const Duration(days: 2))},
        ],
      },
    '/api/admin/comments' => {
        'comments': [
          for (var i = 0; i < 3; i++)
            {'_id': 'c$i', 'text': 'Örnek yorum ${'uzun ' * 20}', 'rating': i + 2, 'car': i == 2 ? null : _car(i), 'user': i == 1 ? null : {'name': 'Uzun İsimli Örnek Kullanıcı Deneme'}, 'createdAt': _ago(const Duration(hours: 9))},
        ],
      },
    '/api/admin/business' => {
        'items': [
          {'_id': 'b1', 'name': 'Örnek Yetkili', 'email': 'uzun.adresli.ornek.galeri@example.com', 'businessName': 'Örnek Otomotiv Sanayi ve Ticaret Limited Şirketi', 'businessPhone': ''},
        ],
      },
    '/api/admin/manual-scrapes' => {
        'today': {'scanned': 14210, 'inserted': 1312, 'updated': 1190, 'deleted': 112, 'durationSeconds': 5400, 'operations': 14},
        'logs': [
          for (final (i, status) in ['success', 'partial', 'error'].indexed)
            {'_id': 'm$i', 'actor': 'scrape.bat', 'source': 'all', 'label': '🚗 Az ilanlı modelleri doldurma turu', 'scanned': 12400, 'inserted': 1180, 'updated': 1090, 'deleted': 114, 'durationSeconds': 3600, 'status': status, 'message': 'Bağlantı koptu', 'createdAt': _ago(Duration(hours: i)), 'bySource': {for (final source in adminSourceKeys) source: {'scanned': 1200, 'inserted': 1110, 'updated': 1120, 'deleted': 1114}}},
        ],
      },
    _ => <String, dynamic>{},
  };
}

/// Testin kendi yazı tipinde her harf bir kare; taşma ölçümü ancak uygulamanın gerçek yazı tipleriyle anlamlı.
Future<void> _loadFonts() async {
  // Dosya adlarının büyük-küçük harfi Linux'ta önemli, kurulumdan kuruluma da değişiyor: ad harfe bakmadan aranır.
  final material = {
    for (final file in Directory('${Platform.environment['FLUTTER_ROOT']}/bin/cache/artifacts/material_fonts').listSync().whereType<File>())
      file.uri.pathSegments.last.toLowerCase(): file.path,
  };
  final families = {
    AppTheme.display: ['assets/fonts/Archivo-SemiBold.ttf', 'assets/fonts/Archivo-Bold.ttf'],
    AppTheme.mono: ['assets/fonts/IBMPlexMono-Medium.ttf', 'assets/fonts/IBMPlexMono-SemiBold.ttf'],
    'Roboto': [material['roboto-regular.ttf']!, material['roboto-medium.ttf']!, material['roboto-bold.ttf']!],
    'MaterialIcons': [material['materialicons-regular.otf']!],
  };
  for (final MapEntry(key: family, value: files) in families.entries) {
    final loader = FontLoader(family);
    for (final file in files.map(File.new)) {
      loader.addFont(file.readAsBytes().then((bytes) => ByteData.view(bytes.buffer)));
    }
    await loader.load();
  }
}

/// Atılan istekler: "POST /api/… {gövde}".
final _sent = <String>[];

void _serve({int status = 200, Object? Function(http.Request request)? answer}) {
  _sent.clear();
  ApiService.testClient = MockClient((request) async {
    if (request.method != 'GET') {
      _sent.add('${request.method} ${request.url.path} ${request.body}');
      await Future<void>.delayed(const Duration(milliseconds: 100));
    }
    final body = status == 200 ? (answer?.call(request) ?? _answer(request)) : {'error': 'Örnek sunucu hatası'};
    return http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json; charset=utf-8'});
  });
}

/// Bütün satırlar çizilsin diye ekran çok uzun tutulur; genişlik 320 dp.
Future<void> _pump(WidgetTester tester, Widget page, {bool dark = false, double scale = 1, double height = 16000}) async {
  tester.view.physicalSize = Size(320, height);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  addTearDown(() => ApiService.testClient = null);
  await tester.pumpWidget(MaterialApp(
    theme: dark ? AppTheme.dark : AppTheme.light,
    home: Builder(builder: (context) => MediaQuery(data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(scale)), child: page)),
  ));
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(_loadFonts);

  final pages = <String, (Widget Function(), String)>{
    'giriş': (() => const AdminScreen(), 'Kararını bekleyenler'),
    'motor': (() => const AdminMotorPage(), 'Kaynak senkronları'),
    'bekçi': (() => const AdminWatcherPage(), 'Bekçi günlüğü'),
    'günlük özet': (() => const AdminDailyPage(), 'Yeni eklenen'),
    'sistem': (() => const AdminSystemPage(), 'Sunucu motoru durdu'),
    'kontrol edilmemiş': (() => const AdminUnverifiedPage(), '4 / 12.214 ilan'),
    'eksik modeller': (() => const AdminRareModelsPage(), 'kaynak bilinmiyor'),
    'ilanlar': (() => const AdminListingsPage(), 'Onay bekliyor'),
    'eski ilanlar': (() => const AdminOldestPage(), 'Toplu dene'),
    'üyeler': (() => const AdminUsersPage(), 'E-posta doğrulanmamış'),
    'yorumlar': (() => const AdminCommentsPage(), 'Silinmiş üye'),
    'şikayetler': (() => const AdminReportsPage(), 'Küfür / hakaret'),
    'talepler': (() => const AdminReportsPage(initialView: AdminReportsView.requests), 'Yeniden aç'),
    'işletme': (() => const AdminBusinessPage(), 'Onayla'),
    'elle tarama': (() => const AdminScrapePage(), 'Yarım kaldı'),
    'trafik': (() => const AdminTrafficPage(), 'Son ziyaretler'),
  };

  for (final MapEntry(key: name, value: (build, expected)) in pages.entries) {
    for (final (dark, scale) in [(false, 1.0), (true, 1.3)]) {
      testWidgets('$name 320 dp, ${dark ? 'koyu' : 'açık'}, ${scale}x yazı: taşma yok', (tester) async {
        _serve();
        await _pump(tester, build(), dark: dark, scale: scale);
        expect(tester.takeException(), isNull);
        expect(find.textContaining(expected, findRichText: true), findsWidgets);
      });
    }

    testWidgets('$name sunucu hatasında mesajı gösterir', (tester) async {
      _serve(status: 500);
      await _pump(tester, build(), height: 2400);
      expect(tester.takeException(), isNull);
      expect(find.textContaining('Örnek sunucu hatası'), findsWidgets);
    });
  }

  group('kararlar', () {
    testWidgets('üye ilanı onaylanır; red sebebi sorulur ve gönderilir', (tester) async {
      _serve();
      await _pump(tester, const AdminListingsPage(initialFilter: 'pending'), height: 3000);
      await tester.tap(find.text('Onayla'));
      await tester.pumpAndSettle();
      expect(_sent.single, contains('"action":"approve"'));

      await tester.tap(find.text('Reddet'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'Plaka görünüyor');
      await tester.pump();
      await tester.tap(find.widgetWithText(FilledButton, 'Reddet'));
      await tester.pumpAndSettle();
      expect(_sent.last, allOf(contains('"action":"reject"'), contains('Plaka görünüyor')));
    });

    testWidgets('silme onaysız istek atmaz', (tester) async {
      _serve();
      await _pump(tester, const AdminListingsPage(), height: 3000);
      await tester.tap(find.byTooltip('Sil').first);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Vazgeç'));
      await tester.pumpAndSettle();
      expect(_sent, isEmpty);
      await tester.tap(find.byTooltip('Sil').first);
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(FilledButton, 'Sil'));
      await tester.pumpAndSettle();
      expect(_sent.single, startsWith('DELETE /api/cars/car0'));
    });

    testWidgets('işletme reddi sebepsiz gönderilmez', (tester) async {
      _serve();
      await _pump(tester, const AdminBusinessPage(), height: 900);
      await tester.tap(find.text('Reddet'));
      await tester.pumpAndSettle();
      expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Reddet')).onPressed, isNull);
      await tester.enterText(find.byType(TextField), 'Belge eksik');
      await tester.pump();
      await tester.tap(find.widgetWithText(FilledButton, 'Reddet'));
      await tester.pumpAndSettle();
      expect(_sent.single, allOf(contains('"approve":false'), contains('Belge eksik')));
      expect(find.text('Bekleyen başvuru yok'), findsOneWidget);
    });

    testWidgets('şikayet kapatılınca listeden düşer; susturma onay ister', (tester) async {
      _serve();
      await _pump(tester, const AdminReportsPage(), height: 3000);
      expect(find.text('Örnek şikayet notu.'), findsOneWidget);
      expect(find.text('Örnek sohbet satırı'), findsNothing);
      await tester.tap(find.text('Sohbeti oku'));
      await tester.pump();
      expect(find.text('Örnek sohbet satırı'), findsOneWidget);

      await tester.tap(find.text('7 gün sustur'));
      await tester.pumpAndSettle();
      expect(_sent, isEmpty);
      await tester.tap(find.text('Sustur'));
      await tester.pumpAndSettle();
      expect(_sent.single, allOf(contains('/api/admin/users/u9/moderate'), contains('"days":7')));

      await tester.tap(find.text('İşlem yapıldı').first);
      await tester.pump(const Duration(milliseconds: 200));
      await tester.pumpAndSettle();
      expect(_sent.last, contains('"status":"reviewed"'));
      expect(find.text('Küfür / hakaret'), findsNothing);
      expect(find.text('İlan satılmış'), findsOneWidget);
    });

    testWidgets('talep notu değişmeden kaydedilmez, değişince gönderilir', (tester) async {
      _serve();
      await _pump(tester, const AdminReportsPage(initialView: AdminReportsView.requests), height: 4000);
      await tester.tap(find.text('Notu kaydet').first);
      await tester.pump();
      expect(_sent, isEmpty);
      await tester.enterText(find.byType(TextField).first, 'Yeni not');
      await tester.pump();
      await tester.tap(find.text('Notu kaydet').first);
      await tester.pumpAndSettle();
      expect(_sent.single, contains('"adminNote":"Yeni not"'));
    });

    testWidgets('kaynağında deneme: bekçi sırası beklenir, sonucu yazılır; elle arşiv geri alınır', (tester) async {
      var polls = 0;
      _serve(answer: (request) {
        if (request.url.path != '/api/admin/listings/verify') return null;
        if (request.method == 'GET') return ++polls < 2 ? {'done': false} : {'done': true, 'status': 'gone', 'archived': true, 'reason': 'Kaynakta kaldırılmış'};
        return request.body.contains('"verify"') ? {'status': 'queued', 'queued': true, 'requestId': 'q1', 'waitMs': 90000} : {'success': true};
      });
      await _pump(tester, const AdminOldestPage(), height: 3000);
      await tester.tap(find.text('Kaynağında dene').first);
      await tester.pump();
      expect(find.text('Bakılıyor…'), findsOneWidget);
      await tester.pump(const Duration(seconds: 2));
      await tester.pump(const Duration(seconds: 2));
      await tester.pumpAndSettle();
      expect(polls, 2);
      expect(find.text('Yayından kalkmış, arşivde'), findsOneWidget);

      await tester.tap(find.text('Arşivle').first);
      await tester.pumpAndSettle();
      expect(_sent.last, contains('"action":"archive"'));
      await tester.tap(find.text('Geri al'));
      await tester.pumpAndSettle();
      expect(_sent.last, contains('"action":"restore"'));
      expect(find.text('Geri al'), findsNothing);
    });

    testWidgets('üye araması sunucuya gider', (tester) async {
      _serve();
      await _pump(tester, const AdminUsersPage(), height: 2000);
      await tester.enterText(find.byType(TextField), 'yok');
      await tester.pump(const Duration(milliseconds: 500));
      await tester.pumpAndSettle();
      expect(find.text('Üye bulunamadı'), findsOneWidget);
    });

    testWidgets('tarama çalışırken ikinci iş başlamaz; sonuç yazılır', (tester) async {
      _serve(answer: (request) => request.url.path == '/api/scrape/run' ? {'message': '✅ Tarama bitti.', 'inserted': 12, 'updated': 8} : null);
      await _pump(tester, const AdminScrapePage(), height: 4000);
      await tester.tap(find.text('Fiyatları eşitle'));
      await tester.tap(find.text('Yeni ilan tara'));
      await tester.pump();
      expect(find.text('Fiyatları eşitle: çalışıyor…'), findsOneWidget);
      // Dönen simge hiç durmadığı için yanıt süresi elle ilerletilir.
      await tester.pump(const Duration(milliseconds: 200));
      await tester.pumpAndSettle();
      expect(_sent.single, contains('"mode":"price-refresh"'));
      expect(find.text('Tarama bitti. 12 yeni, 8 güncellenen ilan.'), findsOneWidget);

      await tester.tap(find.text('Az ilanlı modelleri doldurma turu').first);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(find.text('İşlenen araçlar'), findsOneWidget);
    });

    testWidgets('ziyaretçinin gezintisi açılır', (tester) async {
      _serve();
      await _pump(tester, const AdminTrafficPage(), height: 5000);
      await tester.tap(find.text('Ana sayfa').last);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(find.text('Adresi kopyala'), findsOneWidget);
    });
  });

  group('hesaplar', () {
    test('bilinmeyen doğrulama durumu nötr etiketle yazılır', () {
      final unknown = adminVerifyOutcome({'status': 'yeni-durum', 'reason': '⚠️ Açıklama'});
      expect(unknown.label, 'Sonuç belirsiz');
      expect(unknown.reason, 'Açıklama');
      expect(adminVerifyOutcome(const {}).label, 'Sonuç belirsiz');
      expect(adminVerifyOutcome({'status': 'gone', 'archived': true}).label, 'Yayından kalkmış, arşivde');
      expect(adminVerifyOutcome({'status': 'inventory'}).level, AdminLevel.info);
      // Sonuç çıkmayan deneme yinelenebilir, kesin sonuç yinelenmez.
      expect([for (final s in ['blocked', 'unavailable', 'timeout', 'error', 'yeni-durum']) adminVerifyOutcome({'status': s}).retry], everyElement(isTrue));
      expect([for (final s in ['active', 'gone', 'redirected', 'inventory']) adminVerifyOutcome({'status': s}).retry], everyElement(isFalse));
    });

    test('şikayet sebebi okunur ada çevrilir', () {
      expect(adminReportReason('satildi'), 'İlan satılmış');
      expect(adminReportReason(null), 'Diğer');
      expect(adminReportReason('yeni-sebep'), 'yeni-sebep');
    });

    test('günler ay dönümünde de eskiden yeniye sıralanır', () {
      final days = AdminActivityDay.listOf([
        for (final date in ['13.12.2026', '30.11.2026', '01.12.2026']) {'date': date, 'totals': {'total': _delta(1, 2, 3)}},
      ]);
      expect(days.map((d) => d.date), ['30.11.2026', '01.12.2026', '13.12.2026']);
      expect(days.first.removed, 2);
    });

    test('grafik ekseni yuvarlak sayıda biter', () {
      expect(adminNiceMax(0), 5);
      expect(adminNiceMax(1730), 2000);
      expect(adminNiceMax(1000), 1000);
      expect(adminNiceMax(51), 75);
    });

    test('bekçinin çalışmadığı saatler tek satırda toplanır, gelecek saatler yazılmaz', () {
      final rows = adminHourRows([for (var h = 0; h < 24; h++) {'hour': h, 'checked': h == 9 ? 40 : 0}], nowHour: 12);
      expect(rows.map((r) => (r.idle, adminInt(r.slot['hour']), r.until)), [(true, 0, 8), (false, 9, 9), (true, 10, 12)]);
    });

    test('bekçi durumu haptaki kısa ad ve açıklama olarak ayrılır', () {
      expect(adminWatcherLabel('Kapalı (bilgisayar kapalı ya da uykuda olabilir)'), ('Kapalı', 'Bilgisayar kapalı ya da uykuda olabilir.'));
      expect(adminWatcherLabel('Çalışıyor'), ('Çalışıyor', ''));
      expect(adminWatcherLabel(null), ('Bilinmiyor', ''));
    });

    test('bilgi satırında kısa parça bölünmez, boş parça atlanır', () {
      expect(adminMeta(['Otokoç', '', '18 bakılma']), 'Otokoç · 18\u00A0bakılma');
      expect(adminMeta(['Afyonkarahisar merkezde bir yer']), 'Afyonkarahisar merkezde bir yer');
    });

    test('emoji elenir, %100 yalnız gerçekten tamamsa yazılır', () {
      expect(adminPlain('📦 12 sayfa → okundu'), '12 sayfa → okundu');
      expect(AdminProgress.percentText(999, 1000), '%99,9');
      expect(AdminProgress.percentText(1000, 1000), '%100');
      expect(AdminProgress.percentText(0, 0), '—');
    });

    test('taramadaki araç işlemi eski kayıtlarda türünden çıkarılır', () {
      expect(adminScrapeAction({'action': 'updated'}, const {}), 'updated');
      expect(adminScrapeAction({'status': 'removed'}, const {}), 'deleted');
      expect(adminScrapeAction(const {}, {'label': 'Galeri zenginleştirme', 'updated': 4}), 'updated');
      expect(adminScrapeAction(const {}, {'inserted': 3}), 'inserted');
      expect(adminScrapeSources({'source': 'all'}), 'Bütün kaynaklar');
      expect(adminScrapeSources({'bySource': {'Tur #1': {}, 'Tur #2': {}}}), '2 tur');
    });
  });
}
