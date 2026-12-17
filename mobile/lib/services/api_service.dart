import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:otopiyasa/models/car.dart';
import 'package:otopiyasa/models/account.dart';
import 'package:otopiyasa/models/radar.dart';
import 'package:otopiyasa/models/nearby_page.dart';
import 'package:otopiyasa/models/offer.dart';
import 'package:otopiyasa/models/price_scale.dart';
import 'package:otopiyasa/models/sell_estimate.dart';
import 'package:otopiyasa/services/device_abi.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Giriş: hesap var ama e-posta henüz doğrulanmamış (ekran "tekrar gönder" seçeneği sunar).
class NeedsVerificationException implements Exception {
  NeedsVerificationException(this.message);
  final String message;

  @override
  String toString() => message;
}

/// Tüm API istekleri için ortak istemci:
///  - zaman aşımı: yavaş/kopuk bağlantıda ekran sonsuza dek dönmesin (uzun işler için [timeout] uzatılır),
///  - tek paylaşılan bağlantı: her istekte yeniden TLS el sıkışması yapılmaz (daha hızlı),
///  - yönlendirme: Dart yalnızca GET'teki yönlendirmeyi kendisi izler; sunucu adresi `otopiyasa.app` →
///    `www.otopiyasa.app` gibi yönlendirilirse POST/PATCH/DELETE (giriş, teklif, favori...) 308 ile sessizce
///    başarısız olurdu. Burada yalnızca kendi alan adımıza (otopiyasa.app) yönlendirmeler elle izlenir.
class _Http {
  const _Http();

  static const _defaultTimeout = Duration(seconds: 30);
  static final http.Client _shared = http.Client();
  static http.Client? _override;
  static http.Client get _client => _override ?? _shared;

  Future<http.Response> get(
    Uri url, {
    Map<String, String>? headers,
    Duration timeout = _defaultTimeout,
  }) => _send('GET', url, headers: headers, timeout: timeout);

  Future<http.Response> post(
    Uri url, {
    Map<String, String>? headers,
    Object? body,
    Duration timeout = _defaultTimeout,
  }) => _send('POST', url, headers: headers, body: body, timeout: timeout);

  Future<http.Response> put(
    Uri url, {
    Map<String, String>? headers,
    Object? body,
    Duration timeout = _defaultTimeout,
  }) => _send('PUT', url, headers: headers, body: body, timeout: timeout);

  Future<http.Response> patch(
    Uri url, {
    Map<String, String>? headers,
    Object? body,
    Duration timeout = _defaultTimeout,
  }) => _send('PATCH', url, headers: headers, body: body, timeout: timeout);

  Future<http.Response> delete(
    Uri url, {
    Map<String, String>? headers,
    Object? body,
    Duration timeout = _defaultTimeout,
  }) => _send('DELETE', url, headers: headers, body: body, timeout: timeout);

  static bool _isRedirect(int code) =>
      code == 301 || code == 302 || code == 307 || code == 308;

  Future<http.Response> _send(
    String method,
    Uri url, {
    Map<String, String>? headers,
    Object? body,
    required Duration timeout,
  }) async {
    Future<http.Response> run() async {
      var target = url;
      for (var hop = 0; hop < 4; hop++) {
        final request = http.Request(method, target)..followRedirects = false;
        if (headers != null) request.headers.addAll(headers);
        if (body is String) {
          request.body = body;
        } else if (body is Map<String, String>) {
          request.bodyFields = body;
        }
        final response = await http.Response.fromStream(
          await _client.send(request),
        );
        final location = response.headers['location'];
        if (!_isRedirect(response.statusCode) || location == null) {
          return response;
        }
        final next = target.resolve(location);
        // Kimlik bilgisi taşıyan isteği yalnızca kendi alan adımıza yönlendirmeyi izle.
        if (next.scheme != 'https' || !next.host.endsWith('otopiyasa.app')) {
          return response;
        }
        target = next;
      }
      throw Exception('Sunucu adresi çok fazla yönlendiriyor.');
    }

    return run().timeout(
      timeout,
      onTimeout: () => throw Exception(
        'Sunucu yanıt vermedi, bağlantını kontrol edip tekrar dene.',
      ),
    );
  }
}

const _http = _Http();

class ApiService {
  /// Sunucu adresi.
  ///
  /// VARSAYILAN CANLI SİTE: uygulama hiçbir ayar yapılmadan açıldığında gerçek
  /// verilerle çalışsın diye. Önceden `http://localhost:3000` idi; bu, telefona
  /// kurulan ya da emülatörde açılan uygulamanın boş ekran göstermesine yol
  /// açıyordu çünkü telefonda öyle bir sunucu yok.
  ///
  /// Yerelde geliştirirken şu şekilde geçersiz kılınır:
  ///   flutter run --dart-define=API_BASE_URL=http://localhost:3000
  ApiService._internal({String? baseUrl})
    : baseUrl =
          baseUrl ??
          const String.fromEnvironment(
            'API_BASE_URL',
            defaultValue: 'https://otopiyasa.app',
          );

  /// Tüm ekranlar aynı oturumu paylaşsın diye tek örnek kullanılır.
  static final ApiService _instance = ApiService._internal();
  factory ApiService() => _instance;

  final String baseUrl;
  static const _tokenKey = 'auth_token';

  /// Testlerde gerçek ağ yerine kullanılacak istemci (null: gerçek istemciye dön).
  @visibleForTesting
  static set testClient(http.Client? client) => _Http._override = client;

  /// GÜVENLİK: JWT token'ı şifrelenmiş depolama alanında tutulur.
  /// Android → Keystore, iOS → Keychain. SharedPreferences'tan daha güvenli.
  static const _secureStorage = FlutterSecureStorage(
    aOptions: AndroidOptions(encryptedSharedPreferences: true),
  );

  String? _authToken;
  Map<String, dynamic>? currentUser;
  final authRevision = ValueNotifier<int>(0);

  /// Favoriler başka ekranlarda değişince (ilan sayfasından ekleme/taşıma) artar; Favoriler sekmesi kendini tazeler.
  static final favoritesRevision = ValueNotifier<int>(0);

  bool get isLoggedIn => _authToken != null && currentUser != null;
  bool get isAdmin => currentUser?['role'] == 'admin';

  String get _androidLocalhost => 'http://10.0.2.2:3000';

  /// Sunucunun köküne giden adres (fotoğraf küçültme uç noktası gibi doğrudan adreslenen yollar için).
  String get originUrl => Platform.isAndroid && baseUrl.contains('localhost')
      ? _androidLocalhost
      : baseUrl;

  Uri _uri(String path, [Map<String, String>? query]) {
    final host = Platform.isAndroid && baseUrl.contains('localhost')
        ? _androidLocalhost
        : baseUrl;
    final uri = Uri.parse('$host$path');
    // query null ise adresteki mevcut sorgu korunur (silinmez).
    return query == null ? uri : uri.replace(queryParameters: {...uri.queryParameters, ...query});
  }

  Map<String, String> get _headers => {
    'Content-Type': 'application/json',
    if (_authToken != null) 'Cookie': '$_tokenKey=$_authToken',
  };

  final Completer<void> _sessionRestored = Completer<void>();

  /// Açılıştaki oturum geri yüklemesi bitince tamamlanır. Uygulama bir bağlantıyla (teklif, radar, e-posta doğrulama)
  /// soğuk açıldığında ilk ekran oturum geri gelmeden kurulur; oturum isteyen ekranlar ve oturumu değiştiren akışlar bunu
  /// bekler (yoksa giriş yapmış kullanıcıya "giriş yap" çıkıyor ya da geç biten geri yükleme yeni oturumu eziyordu).
  /// Sunucu yanıt vermezse en çok [limit] kadar beklenir.
  Future<void> sessionReady({Duration limit = const Duration(seconds: 8)}) =>
      _sessionRestored.future.timeout(limit, onTimeout: () {});

  /// Uygulama açılışında kayıtlı token'ı geri yükler ve geçerliliğini doğrular.
  Future<void> restoreSession() async {
    try {
      await _restoreSession();
    } finally {
      if (!_sessionRestored.isCompleted) _sessionRestored.complete();
    }
  }

  Future<void> _restoreSession() async {
    // Güvenli depolamadan oku (eski SharedPreferences'tan geçiş de desteklenir)
    _authToken = await _secureStorage.read(key: _tokenKey);
    if (_authToken == null) {
      // Geçiş: eski sürümlerden kalan SharedPreferences token'ını aktar
      final prefs = await SharedPreferences.getInstance();
      final legacyToken = prefs.getString(_tokenKey);
      if (legacyToken != null) {
        _authToken = legacyToken;
        await _secureStorage.write(key: _tokenKey, value: legacyToken);
        await prefs.remove(_tokenKey); // Düz metni temizle
      }
    }
    if (_authToken == null) return;

    try {
      final user = await me();
      if (user == null) {
        await _clearSession();
      } else {
        currentUser = user;
        authRevision.value++;
      }
    } catch (_) {
      // Sunucuya ulaşılamıyorsa token'ı silme; sonraki istekte tekrar denenir.
    }
  }

  Future<void> _saveToken(String token) async {
    _authToken = token;
    await _secureStorage.write(key: _tokenKey, value: token);
  }

  Future<void> _clearSession() async {
    _authToken = null;
    currentUser = null;
    authRevision.value++;
    await _secureStorage.delete(key: _tokenKey);
  }

  Future<CarsResponse> fetchCars({
    String? q,
    String? brand,
    String? model,
    String? fuelType,
    String? transmission,
    String? sort,
    // Araç tipi: otomobil | suv-pickup | minivan-panelvan | ticari | motosiklet | karavan (bkz. src/lib/vehicle-scope.ts)
    String? vehicleClass,
    bool discountOnly = false,
    bool excludeOutliers = false,
    int page = 1,
    int limit = 24,
    // "Keşfet" dilimi ve dönemi (bkz. home_screen.dart _pickFeedSlot); aynı yenilemenin sayfaları aynısını kullanır.
    int? slot,
    int? bucket,
    // Kilometre aralığı, satıcı tipi (galeriden | bireysel) ve hasar kaydı olmayanlar (web ile aynı adlar).
    int? mileageMin,
    int? mileageMax,
    String? seller,
    bool noDamage = false,
    // Fiyat aralığı (TL): web'deki priceMin / priceMax ile aynı adlar.
    int? priceMin,
    int? priceMax,
    int? yearMin,
    int? yearMax,
  }) async {
    final response = await _http.get(
      _uri('/api/cars', {
        // Keşfet dilimlerinde parametre sırası web ile birebir aynıdır (limit, slot, b, page, compact; karışık sıra varsayılan olduğundan
        // sort gönderilmez): CDN adresin tamamına göre saklar, VM'deki ısıtıcı (src/lib/feed-warm.ts) aynı adresi önceden koyar.
        'limit': '$limit',
        if (slot != null && slot >= 0) 'slot': '$slot',
        if (slot != null && bucket != null) 'b': '$bucket',
        if (q != null && q.isNotEmpty) 'q': q,
        if (brand != null && brand.isNotEmpty) 'brand': brand,
        if (model != null && model.isNotEmpty) 'model': model,
        if (fuelType != null && fuelType.isNotEmpty) 'fuelType': fuelType,
        if (transmission != null && transmission.isNotEmpty)
          'transmission': transmission,
        if (sort != null && sort.isNotEmpty && sort != 'mixed') 'sort': sort,
        if (vehicleClass != null && vehicleClass.isNotEmpty) 'vehicleClass': vehicleClass,
        if (discountOnly) 'discountOnly': 'true',
        if (excludeOutliers) 'excludeOutliers': 'true',
        if (mileageMin != null) 'mileageMin': '$mileageMin',
        if (mileageMax != null) 'mileageMax': '$mileageMax',
        if (seller != null && seller.isNotEmpty) 'seller': seller,
        if (noDamage) 'noDamage': 'true',
        if (priceMin != null) 'priceMin': '$priceMin',
        if (priceMax != null) 'priceMax': '$priceMax',
        if (yearMin != null) 'yearMin': '$yearMin',
        if (yearMax != null) 'yearMax': '$yearMax',
        'page': '$page',
        'compact': '1',
      }),
      headers: _headers,
    );

    if (response.statusCode != 200) {
      throw Exception('Araçlar yüklenemedi (${response.statusCode})');
    }

    return CarsResponse.fromJson(
      jsonDecode(response.body) as Map<String, dynamic>,
    );
  }

  /// Hazır sorgu parametreleriyle arama (asistanın önerdiği "/?priceMax=…&fuelType=…" gibi
  /// bağlantılar; fiyat/yıl/şehir filtreleri ana sayfanın filtre çubuğunda yok).
  Future<CarsResponse> fetchCarsByQuery(
    Map<String, String> params, {
    int page = 1,
    int limit = 24,
  }) async {
    final response = await _http.get(
      _uri('/api/cars', {
        ...params,
        'page': '$page',
        'limit': '$limit',
        'compact': '1',
      }),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception('Araçlar yüklenemedi (${response.statusCode})');
    }
    return CarsResponse.fromJson(
      jsonDecode(response.body) as Map<String, dynamic>,
    );
  }

  /// Marka seçilince o markanın gerçek modelleriyle dolan filtre listesi —
  /// web'deki CarFilters ile aynı kaynağı (`getBrandModelOptions`) kullanır.
  static final _brandModelsCache = <String, Map<String, dynamic>>{};

  /// web'deki CarFilters ile aynı kaynağı (`getBrandModelOptions`) kullanır.
  /// Önbellekli: ekrana her girişte ağ beklemeden anında (0ms) açılır.
  Future<Map<String, dynamic>> fetchBrandModels({String? vehicleClass}) async {
    final key = vehicleClass ?? 'all';
    final cached = _brandModelsCache[key];
    if (cached != null) return cached;

    final response = await _http.get(
      _uri('/api/filters/brand-models', {
        'families': '1',
        if (vehicleClass != null && vehicleClass.isNotEmpty) 'vehicleClass': vehicleClass,
      }),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception('Marka/model listesi yüklenemedi');
    }
    final data = jsonDecode(response.body) as Map<String, dynamic>;
    _brandModelsCache[key] = data;
    return data;
  }

  /// Piyasa temposu (benzer ilanların yayında kalma süresi, pazarlık payı); veri yetersizse null.
  /// Sunucu sonucu 6 saat CDN'de tutar (bkz. src/app/api/cars/[id]/tempo).
  Future<Map<String, dynamic>?> fetchTempo(String id) async {
    try {
      final response = await _http.get(_uri('/api/cars/$id/tempo'), headers: _headers);
      if (response.statusCode != 200) return null;
      final body = jsonDecode(response.body) as Map<String, dynamic>;
      return body['tempo'] as Map<String, dynamic>?;
    } catch (_) {
      return null;
    }
  }

  /// İlanın fiyat skalası (emsal kademeleri: yıl, km, hasar, donanım). Hesaplanamazsa (ilan yok, sunucu hatası) null.
  Future<PriceScale?> fetchPriceScale(String id) async {
    try {
      final response = await _http.get(_uri('/api/cars/$id/price-scale'), headers: _headers);
      if (response.statusCode != 200) return null;
      return PriceScale.fromJson(jsonDecode(response.body) as Map<String, dynamic>);
    } catch (_) {
      return null;
    }
  }

  /// İlanın km başına yakıt maliyeti; hesaplanamıyorsa (elektrikli, tüketim bilinmiyor) null.
  Future<Map<String, dynamic>?> fetchFuelCost(String id) async {
    try {
      final response = await _http.get(
        _uri('/api/cars/$id/fuel-cost'),
        headers: _headers,
      );
      if (response.statusCode != 200) return null;
      final body = jsonDecode(response.body) as Map<String, dynamic>;
      return body['fuelCost'] as Map<String, dynamic>?;
    } catch (_) {
      return null;
    }
  }

  /// Benzer ilanların sonraki sayfası (web'deki "Daha fazlasını gör" ile aynı uç ve sıra). Hata olursa istisna fırlatır:
  /// ekran düğmeyi "Tekrar dene"ye çevirir.
  Future<List<CarListing>> fetchSimilarCars(String id, {required int offset, int limit = 24}) async {
    final response = await _http.get(_uri('/api/cars/$id/similar?offset=$offset&limit=$limit'), headers: _headers);
    if (response.statusCode != 200) throw Exception('Benzer ilanlar yüklenemedi');
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['items'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(CarListing.fromJson)
        .toList();
  }

  Future<CarListing> fetchCar(String id) async {
    final response = await _http.get(_uri('/api/cars/$id'), headers: _headers);
    if (response.statusCode != 200) {
      if (response.statusCode == 404) {
        throw Exception('Bu ilan yayından kaldırılmış veya bulunamadı.');
      }
      throw Exception('Araç detayı yüklenemedi');
    }
    return CarListing.fromJson(
      jsonDecode(response.body) as Map<String, dynamic>,
    );
  }

  /// İlan açıldı bildirimi: görüntülenme sayacı artar ve kaynakta uzun süredir kontrol edilmeyen ilan
  /// bekçinin sırasında öne alınır (web'deki ViewCounter ile aynı). Hata önemsizdir.
  Future<void> reportView(String id) async {
    try {
      await _http.post(_uri('/api/cars/$id/view'), headers: _headers);
    } catch (_) {}
  }

  /// Demo veri yükleme — /api/seed endpoint'ini kullanır.
  /// NOT: /api/scrape/run admin yetkisi veya scrape secret gerektirdiği için
  /// normal kullanıcı olarak çalışmıyordu. /api/seed bu kısıtı taşımaz.
  Future<void> importDemoListings() async {
    final response = await _http.post(
      _uri('/api/seed'),
      headers: _headers,
      body: jsonEncode({}),
    );
    if (response.statusCode != 200) {
      final body = jsonDecode(response.body) as Map<String, dynamic>;
      throw Exception(body['error'] as String? ?? 'Demo veri yüklenemedi');
    }
  }

  /// Giriş/kayıt. Kayıt sonrası e-posta doğrulaması gerekiyorsa (oturum açılmaz) sunucunun
  /// mesajını döner; oturum açıldıysa null.
  Future<String?> auth({
    required bool register,
    required String email,
    required String password,
    String? name,
  }) async {
    final response = await _http.post(
      _uri('/api/auth/${register ? 'register' : 'login'}'),
      headers: _headers,
      body: jsonEncode({
        'email': email,
        'password': password,
        if (register && name != null) 'name': name,
      }),
    );

    if (response.statusCode != 200) {
      Map<String, dynamic> failure = {};
      try {
        failure = jsonDecode(response.body) as Map<String, dynamic>;
      } catch (_) {
        // gövde JSON değilse varsayılan mesaj
      }
      final message =
          failure['error'] as String? ?? 'Kimlik doğrulama başarısız';
      if (failure['needsVerification'] == true) {
        throw NeedsVerificationException(message);
      }
      throw Exception(message);
    }

    final answer = jsonDecode(response.body) as Map<String, dynamic>;
    if (answer['requiresVerification'] == true) {
      return answer['message']?.toString() ??
          'Hesabın oluşturuldu. E-posta adresine gönderdiğimiz doğrulama bağlantısına tıkla.';
    }

    // httpOnly cookie mobilde otomatik saklanmaz; Set-Cookie'den token'ı çek.
    final setCookie = response.headers['set-cookie'] ?? '';
    final match = RegExp('$_tokenKey=([^;]+)').firstMatch(setCookie);
    if (match != null) {
      await _saveToken(match.group(1)!);
    }

    final body = jsonDecode(response.body) as Map<String, dynamic>;
    currentUser = body['user'] as Map<String, dynamic>?;
    currentUser ??= await me();
    authRevision.value++;
    return null;
  }

  /// Sunucuda Google girişi yapılandırılmış mı (bkz. api/auth/google/status). Ulaşılamazsa düğme gizlenir.
  /// Son bilinen Google girişi durumu (oturum boyunca); giriş ekranı açılır açılmaz bunu kullanır.
  static bool? lastGoogleLoginEnabled;

  /// Sunucuda Google girişi açık mı. Ağ hatasında null: düğme bağlantı yüzünden gizlenmesin.
  Future<bool?> googleLoginEnabled() async {
    try {
      final response = await _http.get(_uri('/api/auth/google/status'), headers: _headers, timeout: const Duration(seconds: 10));
      if (response.statusCode != 200) return null;
      final body = jsonDecode(response.body) as Map<String, dynamic>;
      final enabled = body['enabled'] == true;
      lastGoogleLoginEnabled = enabled;
      return enabled;
    } catch (_) {
      return null;
    }
  }

  /// Tarayıcıda açılacak Google giriş adresi. İşlem bitince sonuç uygulamaya bağlantıyla döner.
  Uri googleLoginStartUri() => _uri('/api/auth/google/start', {'app': '1'});

  /// Google dönüşündeki tek kullanımlık bileti oturuma çevirir. Token, [auth] ile aynı şekilde saklanır.
  Future<void> exchangeGoogleTicket(String code) async {
    final response = await _http.post(
      _uri('/api/auth/google/exchange'),
      headers: _headers,
      body: jsonEncode({'code': code}),
    );

    if (response.statusCode != 200) {
      Map<String, dynamic> failure = {};
      try {
        failure = jsonDecode(response.body) as Map<String, dynamic>;
      } catch (_) {
        // gövde JSON değilse varsayılan mesaj
      }
      throw Exception(failure['error'] as String? ?? 'Google ile giriş tamamlanamadı.');
    }

    final setCookie = response.headers['set-cookie'] ?? '';
    final match = RegExp('$_tokenKey=([^;]+)').firstMatch(setCookie);
    if (match != null) {
      await _saveToken(match.group(1)!);
    }

    final body = jsonDecode(response.body) as Map<String, dynamic>;
    currentUser = body['user'] as Map<String, dynamic>?;
    currentUser ??= await me();
    authRevision.value++;
  }

  /// Giriş yapmadan şifre sıfırlama: e-postaya 6 haneli kod gider (web bağlantı gönderir).
  Future<String> requestPasswordResetCode(String email) async {
    final response = await _http.post(
      _uri('/api/auth/forgot-password'),
      headers: _headers,
      body: jsonEncode({'email': email, 'method': 'code'}),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Kod gönderilemedi'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return body['message']?.toString() ?? 'Kod gönderildi.';
  }

  Future<String> resetPasswordWithCode({
    required String email,
    required String code,
    required String newPassword,
  }) async {
    final response = await _http.post(
      _uri('/api/auth/reset-password'),
      headers: _headers,
      body: jsonEncode({
        'email': email,
        'code': code,
        'password': newPassword,
        'confirmPassword': newPassword,
      }),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Şifre sıfırlanamadı'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return body['message']?.toString() ?? 'Şifren güncellendi.';
  }

  /// E-postadaki doğrulama bağlantısı uygulamada açıldığında (web'deki /verify-email sayfasının işi). Sunucu hesabı etkinleştirip
  /// oturum açar; token [auth] ile aynı şekilde saklanır. Hesap zaten doğrulanmışsa oturum açılmaz, [alreadyVerified] true döner.
  Future<({bool alreadyVerified, String message})> verifyEmail({required String email, required String token}) async {
    final response = await _http.post(
      _uri('/api/auth/verify-email'),
      headers: _headers,
      body: jsonEncode({'email': email, 'token': token}),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'E-posta doğrulanamadı'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    if (body['alreadyVerified'] == true) {
      return (alreadyVerified: true, message: body['message']?.toString() ?? 'E-postan zaten doğrulanmış.');
    }
    final match = RegExp('$_tokenKey=([^;]+)').firstMatch(response.headers['set-cookie'] ?? '');
    if (match != null) {
      await _saveToken(match.group(1)!);
      currentUser = body['user'] as Map<String, dynamic>?;
      currentUser = await me() ?? currentUser;
      authRevision.value++;
    }
    return (alreadyVerified: false, message: body['message']?.toString() ?? 'E-posta adresin doğrulandı.');
  }

  /// E-postadaki şifre sıfırlama bağlantısıyla yeni şifre (web'deki /reset-password sayfasının işi). Sunucu o hesabın bütün
  /// oturumlarını kapatır: bu cihazda aynı hesap açıksa yerel oturum da silinir (yoksa sonraki istekler 401 alırdı).
  Future<String> resetPasswordWithLink({
    required String email,
    required String token,
    required String newPassword,
  }) async {
    final response = await _http.post(
      _uri('/api/auth/reset-password'),
      headers: _headers,
      body: jsonEncode({
        'email': email,
        'token': token,
        'password': newPassword,
        'confirmPassword': newPassword,
      }),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Şifre sıfırlanamadı'));
    }
    final signedInEmail = currentUser?['email']?.toString().toLowerCase().trim();
    if (signedInEmail != null && signedInEmail == email.toLowerCase().trim()) await _clearSession();
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return body['message']?.toString() ?? 'Şifren güncellendi.';
  }

  /// Doğrulama e-postasını yeniden gönderir (bağlantı kaybolduysa ya da süresi dolduysa).
  Future<String> resendVerification(String email) async {
    final response = await _http.post(
      _uri('/api/auth/resend-verification'),
      headers: _headers,
      body: jsonEncode({'email': email}),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Doğrulama e-postası gönderilemedi'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return body['message']?.toString() ?? 'Doğrulama bağlantısı gönderildi.';
  }

  /// Hesabımın açık olduğu cihazlar (web'deki "Cihazlarım" ile aynı).
  Future<List<Map<String, dynamic>>> fetchSessions() async {
    final response = await _http.get(_uri('/api/sessions'), headers: _headers);
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Cihazlar yüklenemedi'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['sessions'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .toList();
  }

  /// Bir cihazın oturumunu kapatır. Kapatılan bu cihazsa yerel oturum da temizlenir; true döner.
  Future<bool> revokeSession(String id) async {
    final response = await _http.delete(
      _uri('/api/sessions/$id'),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Oturum kapatılamadı'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    final wasCurrent = body['wasCurrent'] == true;
    if (wasCurrent) await _clearSession();
    return wasCurrent;
  }

  Future<Map<String, dynamic>?> me() async {
    final response = await _http.get(_uri('/api/auth/me'), headers: _headers);
    if (response.statusCode != 200) return null;
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return body['user'] as Map<String, dynamic>?;
  }

  Future<void> logout() async {
    try {
      await _http.post(_uri('/api/auth/logout'), headers: _headers);
    } catch (_) {
      // Sunucuya ulaşılamasa bile yerel oturumu temizle.
    }
    await _clearSession();
  }

  Future<FavoritesResult> fetchFavorites() async {
    final response = await _http.get(_uri('/api/favorites'), headers: _headers);
    if (response.statusCode == 401) {
      throw Exception('Favoriler için giriş yapmalısınız');
    }
    if (response.statusCode != 200) {
      throw Exception('Favoriler yüklenemedi');
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return FavoritesResult(
      available: (body['favorites'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(CarListing.fromJson)
          .toList(),
      unavailable: (body['unavailable'] as List<dynamic>? ?? [])
          .whereType<Map<String, dynamic>>()
          .map(UnavailableFavorite.fromJson)
          .toList(),
      lists: FavoriteList.parseAll(body['lists']),
      meta: FavoriteMeta.parseMap(body['meta']),
    );
  }

  /// Hafif durum: favori kimlikleri + listeler + ilan ayarları (ilan sayfasındaki kalp için).
  Future<({Set<String> ids, List<FavoriteList> lists, Map<String, FavoriteMeta> meta})> fetchFavoriteState() async {
    final response = await _http.get(_uri('/api/favorites', {'ids': '1'}), headers: _headers);
    if (response.statusCode == 401) throw Exception('Favoriler için giriş yapmalısın');
    if (response.statusCode != 200) throw Exception('Favoriler yüklenemedi');
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (
      ids: (body['ids'] as List<dynamic>? ?? const []).map((e) => e.toString()).toSet(),
      lists: FavoriteList.parseAll(body['lists']),
      meta: FavoriteMeta.parseMap(body['meta']),
    );
  }

  /// İlanın not ve bildirim ayarını günceller (yalnızca verilen alanlar değişir).
  Future<FavoriteMeta> saveFavoriteMeta(
    String carId, {
    String? note,
    String? alertMode,
    int? alertBelow,
    bool clearBelow = false,
    bool? alertEmail,
    bool? alertPush,
  }) async {
    final response = await _http.put(
      _uri('/api/favorites/meta'),
      headers: _headers,
      body: jsonEncode({
        'carId': carId,
        'note': ?note,
        'alertMode': ?alertMode,
        if (clearBelow) 'alertBelow': null else 'alertBelow': ?alertBelow,
        'alertEmail': ?alertEmail,
        'alertPush': ?alertPush,
      }),
    );
    if (response.statusCode != 200) throw Exception(_errorOf(response, 'Ayar kaydedilemedi'));
    return FavoriteMeta.fromJson((jsonDecode(response.body) as Map<String, dynamic>)['meta'] as Map<String, dynamic>);
  }

  /// Favori listesi uçlarının ortak çağrısı: başarılıysa sunucudaki güncel listeleri döner.
  Future<List<FavoriteList>> _listsCall(String method, String path, {Map<String, dynamic>? body}) async {
    final uri = _uri('/api/favorites/lists$path');
    final payload = body == null ? null : jsonEncode(body);
    final http.Response response;
    switch (method) {
      case 'POST':
        response = await _http.post(uri, headers: _headers, body: payload);
      case 'PATCH':
        response = await _http.patch(uri, headers: _headers, body: payload);
      case 'DELETE':
        response = await _http.delete(uri, headers: _headers);
      default:
        response = await _http.get(uri, headers: _headers);
    }
    if (response.statusCode == 401) throw Exception('Listeler için giriş yapmalısın');
    if (response.statusCode != 200) throw Exception(_errorOf(response, 'İşlem yapılamadı'));
    return FavoriteList.parseAll((jsonDecode(response.body) as Map<String, dynamic>)['lists']);
  }

  Future<List<FavoriteList>> fetchFavoriteLists() => _listsCall('GET', '');

  /// Yeni liste açar; [carId] verilirse ilan hemen eklenir (ve favorilere de girer).
  Future<List<FavoriteList>> createFavoriteList(String name, {String? carId}) =>
      _listsCall('POST', '', body: {'name': name, 'carId': ?carId});

  Future<List<FavoriteList>> renameFavoriteList(String listId, String name) =>
      _listsCall('PATCH', '/$listId', body: {'name': name});

  Future<List<FavoriteList>> deleteFavoriteList(String listId) => _listsCall('DELETE', '/$listId');

  /// İlanı bu listeye taşır (öteki listelerden çıkar; favorilerde değilse favorilere de girer). "default" = Favori Listem.
  Future<List<FavoriteList>> moveToFavoriteList(String listId, String carId) =>
      _listsCall('PATCH', '/$listId', body: {'add': carId});

  /// İlanı favorilere ekler; [listId] verilirse o listeye, yoksa "Favori Listem"e koyar.
  Future<void> addFavorite(String carId, {String? listId}) async {
    final response = await _http.post(
      _uri('/api/favorites'),
      headers: _headers,
      body: jsonEncode({'carId': carId, 'listId': ?listId}),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Favoriye eklenemedi'));
    }
  }

  Future<void> removeFavorite(String carId) async {
    final response = await _http.delete(
      _uri('/api/favorites'),
      headers: _headers,
      body: jsonEncode({'carId': carId}),
    );
    if (response.statusCode != 200) {
      throw Exception('Favoriden çıkarılamadı');
    }
  }

  // ---------------------------------------------------------------------------
  // TEKLİF / PAZARLIK
  //
  // Web ile AYNI uç noktalar kullanılıyor; veri tek yerde (Atlas) durduğu için
  // uygulamadan verilen teklif tarayıcıda, tarayıcıdan verilen uygulamada
  // anında görünür. Ayrı bir senkronizasyon katmanı yok.
  // ---------------------------------------------------------------------------

  /// Sunucu hatasındaki açıklamayı kullanıcıya aynen gösterebilmek için ayıklar.
  /// (ör. "Satıcı bu ilan için en az 600.000 ₺ teklif kabul ediyor.")
  String _errorOf(http.Response response, String fallback) {
    try {
      final body = jsonDecode(response.body) as Map<String, dynamic>;
      final message = body['error']?.toString();
      if (message != null && message.isNotEmpty) return message;
    } catch (_) {
      // gövde JSON değilse varsayılana düş
    }
    return fallback;
  }

  /// Alıcı olarak verdiğim teklifler (web'deki "Tekliflerim" ile aynı).
  Future<List<Offer>> fetchMyOffers({String role = 'buying'}) async {
    final response = await _http.get(
      _uri('/api/offers', {'role': role}),
      headers: _headers,
    );
    if (response.statusCode == 401) {
      throw Exception('Teklifler için giriş yapmalısınız');
    }
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Teklifler yüklenemedi'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['items'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(Offer.fromJson)
        .toList();
  }

  Future<Offer> fetchOffer(String offerId) async {
    final response = await _http.get(
      _uri('/api/offers/$offerId'),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Teklif yüklenemedi'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return Offer.fromJson(body['offer'] as Map<String, dynamic>);
  }

  /// Teklif ver. Dönen id ile kanal ekranına gidilir.
  Future<String> createOffer({
    required String carId,
    required int amount,
  }) async {
    final response = await _http.post(
      _uri('/api/offers'),
      headers: _headers,
      body: jsonEncode({'carId': carId, 'amount': amount}),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Teklif gönderilemedi'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return body['id']?.toString() ?? '';
  }

  /// Satıcı kabul/ret verir (`accept` / `reject`) ya da mesaj yollar (`message`).
  Future<void> offerAction(
    String offerId, {
    required String action,
    String? text,
  }) async {
    final response = await _http.post(
      _uri('/api/offers/$offerId'),
      headers: _headers,
      body: jsonEncode({'action': action, 'text': ?text}),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'İşlem tamamlanamadı'));
    }
  }

  // ---------------------------------------------------------------------------
  // SORU - CEVAP
  // ---------------------------------------------------------------------------

  Future<List<ListingQuestion>> fetchQuestions(String carId) async {
    final response = await _http.get(
      _uri('/api/questions', {'carId': carId}),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception('Sorular yüklenemedi');
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['items'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(ListingQuestion.fromJson)
        .toList();
  }

  Future<void> askQuestion({
    required String carId,
    required String text,
  }) async {
    final response = await _http.post(
      _uri('/api/questions'),
      headers: _headers,
      body: jsonEncode({'carId': carId, 'text': text}),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Soru gönderilemedi'));
    }
  }

  /// Yalnızca ilan sahibi yanıtlayabilir (sunucu da doğruluyor).
  Future<void> answerQuestion({
    required String questionId,
    required String answer,
  }) async {
    final response = await _http.post(
      _uri('/api/questions/$questionId'),
      headers: _headers,
      body: jsonEncode({'answer': answer}),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Cevap kaydedilemedi'));
    }
  }

  // ---------------------------------------------------------------------------
  // İLAN VERME / İLANLARIM
  // ---------------------------------------------------------------------------

  /// Kendi ilanlarım (moderasyon durumu dahil).
  Future<List<MyListing>> fetchMyListings() async {
    final response = await _http.get(_uri('/api/listings'), headers: _headers);
    if (response.statusCode == 401) {
      throw Exception('İlanların için giriş yapmalısın');
    }
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'İlanlar yüklenemedi'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['items'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(MyListing.fromJson)
        .toList();
  }

  /// İlan oluştur ya da (listingId verilirse) güncelle.
  ///
  /// `images` web ile AYNI biçimde gönderilir: `data:image/jpeg;base64,...`
  /// Sunucu hem http(s) adreslerini hem data URI'leri kabul ediyor.
  /// Dönen `status`: approved | pending | rejected (yapay zeka denetimi).
  Future<Map<String, dynamic>> saveListing({
    String? listingId,
    required String brand,
    required String model,
    required int year,
    required int price,
    required int mileage,
    required String city,
    String district = '',
    required String contactPhone,
    String description = '',
    String fuelType = 'Bilinmiyor',
    String transmission = 'Bilinmiyor',
    String bodyType = 'Belirtilmemiş',
    String color = 'Belirtilmemiş',
    int minOffer = 0,
    List<String> images = const [],
    /// orijinal | boyali | hasarli. Null: bilinmiyor (sunucu kayıtlı değeri korur).
    String? damage,
    /// Motor hacmi (litre). Null: boş ya da elektrikli.
    double? engineSize,
  }) async {
    final payload = {
      'brand': brand,
      'model': model,
      'year': year,
      'price': price,
      'mileage': mileage,
      'city': city,
      'district': district,
      'contactPhone': contactPhone,
      'description': description,
      'fuelType': fuelType,
      'transmission': transmission,
      'bodyType': bodyType,
      'color': color,
      'minOffer': minOffer,
      'images': images,
      'damage': damage,
      'engineSize': engineSize,
    };

    final uri = _uri(
      listingId == null ? '/api/listings' : '/api/listings/$listingId',
    );
    final response = listingId == null
        ? await _http.post(uri, headers: _headers, body: jsonEncode(payload))
        : await _http.patch(uri, headers: _headers, body: jsonEncode(payload));

    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'İlan kaydedilemedi'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// Satış formu fiyat aralığı. Fiyat gönderilmez: aralık araç özelliklerine bağlıdır, fiyat kuralı istemcide uygulanır.
  Future<SellEstimate> estimateSell(Map<String, dynamic> body) async {
    final response = await _http.post(
      _uri('/api/sell/estimate'),
      headers: _headers,
      body: jsonEncode(body),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Fiyat aralığı alınamadı'));
    }
    return SellEstimate.fromJson(jsonDecode(response.body) as Map<String, dynamic>);
  }

  Future<void> deleteListing(String listingId) async {
    final response = await _http.delete(
      _uri('/api/listings/$listingId'),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'İlan silinemedi'));
    }
  }

  /// Kendi ilanını "satıldı" işaretle / tekrar yayına al (silmeden — bkz.
  /// web ListingStatusToggle). status: 'active' | 'sold'.
  Future<void> setListingStatus(String listingId, String status) async {
    final response = await _http.patch(
      _uri('/api/listings/$listingId/status'),
      headers: _headers,
      body: jsonEncode({'status': status}),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Durum güncellenemedi'));
    }
  }

  // ---------------------------------------------------------------------------
  // ŞİKAYET (ilan ya da teklif sohbeti)
  // ---------------------------------------------------------------------------

  /// Bir ilanı bildir. reason: satildi | yanlis-bilgi | dolandiricilik | uygunsuz | diger
  Future<void> reportListing({
    required String carId,
    required String reason,
    String note = '',
  }) async {
    final response = await _http.post(
      _uri('/api/reports'),
      headers: _headers,
      body: jsonEncode({'carId': carId, 'reason': reason, 'note': note}),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Şikayet gönderilemedi'));
    }
  }

  /// Kabul edilmiş bir teklif sohbetini bildir (küfür/hakaret, dolandırıcılık vb.).
  /// reason: kufur-hakaret | dolandiricilik | uygunsuz | diger
  Future<void> reportChat({
    required String offerId,
    required String reason,
    String note = '',
  }) async {
    final response = await _http.post(
      _uri('/api/reports'),
      headers: _headers,
      body: jsonEncode({'offerId': offerId, 'reason': reason, 'note': note}),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Şikayet gönderilemedi'));
    }
  }

  // ---------------------------------------------------------------------------
  // YAKINIMDAKİ İLANLAR
  // ---------------------------------------------------------------------------

  /// Yarıçap içindeki ilanların bir sayfası (bkz. api/nearby: radiusKm modu). [vehicleClass] null ise tüm sınıflar.
  Future<NearbyPage> fetchNearbyPage({
    required double lat,
    required double lng,
    required int page,
    double radiusKm = 10,
    int pageSize = 24,
    String? vehicleClass,
    String sort = 'distance',
  }) async {
    final response = await _http.get(
      _uri('/api/nearby', {
        'lat': '$lat',
        'lng': '$lng',
        'radiusKm': '$radiusKm',
        'page': '$page',
        'pageSize': '$pageSize',
        'sort': sort,
        'vehicleClass': ?vehicleClass,
      }),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Yakındaki ilanlar alınamadı'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return NearbyPage.fromJson(body);
  }

  // ---------------------------------------------------------------------------
  // BİLDİRİMLER
  // ---------------------------------------------------------------------------

  Future<List<AppNotification>> fetchNotifications() async {
    final response = await _http.get(
      _uri('/api/notifications'),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Bildirimler yüklenemedi'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['items'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(AppNotification.fromJson)
        .toList();
  }

  /// Tümünü okundu işaretler (web'deki zil ile aynı uç nokta).
  Future<void> markNotificationsRead() async {
    await _http.post(
      _uri('/api/notifications'),
      headers: _headers,
      body: jsonEncode({}),
    );
  }

  /// Tüm bildirimleri siler ("Bildirimleri temizle").
  Future<void> clearNotifications() async {
    final response = await _http.delete(_uri('/api/notifications'), headers: _headers);
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Bildirimler temizlenemedi'));
    }
  }

  // ---------------------------------------------------------------------------
  // RADAR (kriterine uyan ilan düşünce bildirim) ve ortalama fiyat alarmı
  // ---------------------------------------------------------------------------

  Future<List<Radar>> fetchRadars() async {
    final response = await _http.get(_uri('/api/radar'), headers: _headers);
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Radarlar yüklenemedi'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['radars'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(Radar.fromJson)
        .toList();
  }

  /// [filters]: marka, model, fiyat/yıl/km aralığı, yakıt, vites, şehir, market ("below" | "deal")...
  /// Ortalama alarmı için kind: "avg" ve targetAvgPrice verilir.
  Future<Radar> createRadar({
    required Map<String, dynamic> filters,
    String kind = 'radar',
    String name = '',
    int? targetAvgPrice,
    bool notifyPush = true,
    bool notifyEmail = false,
    bool includePriceDrops = true,
  }) async {
    final response = await _http.post(
      _uri('/api/radar'),
      headers: _headers,
      body: jsonEncode({
        'kind': kind,
        'filters': filters,
        'name': name,
        'targetAvgPrice': ?targetAvgPrice,
        'notifyPush': notifyPush,
        'notifyEmail': notifyEmail,
        'includePriceDrops': includePriceDrops,
      }),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Radar kurulamadı'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return Radar.fromJson(body['radar'] as Map<String, dynamic>);
  }

  /// Aç/kapat ve kanal seçimi (notifyPush, notifyEmail, includePriceDrops, active).
  Future<Radar> updateRadar(String id, Map<String, dynamic> change) async {
    final response = await _http.patch(
      _uri('/api/radar/$id'),
      headers: _headers,
      body: jsonEncode(change),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Radar güncellenemedi'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return Radar.fromJson(body['radar'] as Map<String, dynamic>);
  }

  Future<void> deleteRadar(String id) async {
    final response = await _http.delete(_uri('/api/radar/$id'), headers: _headers);
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Radar silinemedi'));
    }
  }

  /// Radarın yakaladığı ilanlar (en yeni önce) ve yayından kalkan eşleşme sayısı.
  Future<(List<RadarHit>, int)> fetchRadarHits(String id) async {
    final response = await _http.get(_uri('/api/radar/$id/hits'), headers: _headers);
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Eşleşmeler yüklenemedi'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    final items = (body['items'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(RadarHit.fromJson)
        .whereType<RadarHit>()
        .toList();
    return (items, (body['removed'] as num?)?.toInt() ?? 0);
  }

  /// Formdaki ölçüte şu an uyan ve son 7 günde düşen ilan sayısı.
  Future<RadarPreview> previewRadar(Map<String, dynamic> filters) async {
    final query = <String, String>{
      for (final entry in filters.entries)
        if (entry.value != null && entry.value.toString().isNotEmpty) entry.key: entry.value.toString(),
    };
    final response = await _http.get(_uri('/api/radar/preview', query), headers: _headers);
    if (response.statusCode != 200) return const RadarPreview(ok: false);
    return RadarPreview.fromJson(jsonDecode(response.body) as Map<String, dynamic>);
  }

  // ---------------------------------------------------------------------------
  // FİYAT TAHMİNİ / KARŞILAŞTIRMA / ASİSTAN
  // ---------------------------------------------------------------------------

  /// Tahmin: vites, yakıt, paket ve parça şeması (id + durum: lokal | boyali | degisen) isteğe bağlı; sunucu beyaz listeden geçirir
  /// (bkz. src/lib/predict-form-input.ts).
  Future<Map<String, dynamic>> predictPrice({
    required String brand,
    required String model,
    required int year,
    required int mileage,
    String condition = 'clean',
    String? transmission,
    String? fuelType,
    String? variant,
    List<Map<String, String>>? parts,
  }) async {
    final response = await _http.post(
      _uri('/api/predict-price'),
      timeout: const Duration(seconds: 60),
      headers: _headers,
      body: jsonEncode({
        'brand': brand,
        'model': model,
        'year': year,
        'mileage': mileage,
        'condition': condition,
        'transmission': ?transmission,
        'fuelType': ?fuelType,
        'variant': ?variant,
        if (parts != null && parts.isNotEmpty) 'parts': parts,
      }),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Tahmin yapılamadı'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  Future<List<CarListing>> compareCars(List<String> ids) async {
    final response = await _http.get(
      _uri('/api/compare', {'ids': ids.join(',')}),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Karşılaştırma yüklenemedi'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['cars'] as List<dynamic>? ??
            body['items'] as List<dynamic>? ??
            [])
        .whereType<Map<String, dynamic>>()
        .map(CarListing.fromJson)
        .toList();
  }

  /// AI (Gemini) karşılaştırma özeti — 2-4 araç arasında kısa bir öneri metni.
  Future<String?> compareSummary(List<String> ids) async {
    final response = await _http.post(
      _uri('/api/compare/summary'),
      timeout: const Duration(seconds: 60),
      headers: _headers,
      body: jsonEncode({'ids': ids}),
    );
    if (response.statusCode != 200) return null;
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return body['summary'] as String?;
  }

  /// Donanım kural motorunun "bilinmiyor" bıraktığı öğeler için AI (Gemini) tahmini — araç başına sunucuda
  /// önbelleklenir. Döner: carId -> itemId -> present (true/false). Tahmin yoksa boş map döner.
  Future<Map<String, Map<String, bool>>> compareEquipmentAi(List<String> ids) async {
    final response = await _http.post(
      _uri('/api/compare/equipment-ai'),
      timeout: const Duration(seconds: 30),
      headers: _headers,
      body: jsonEncode({'ids': ids}),
    );
    if (response.statusCode != 200) return {};
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    final raw = body['guesses'] as Map<String, dynamic>? ?? {};
    return raw.map((carId, itemMap) => MapEntry(
          carId,
          (itemMap as Map<String, dynamic>? ?? {}).map((itemId, v) => MapEntry(itemId, v == true)),
        ));
  }

  /// Fotoğraftan otomatik doldurma — Gemini Vision marka/model/yıl/hasar
  /// durumunu tanır. `images`: [{image: base64, mimeType: 'image/jpeg'}].
  Future<Map<String, dynamic>?> analyzeCarPhoto(
    List<Map<String, String>> images,
  ) async {
    final response = await _http.post(
      _uri('/api/predict-price/analyze-photo'),
      timeout: const Duration(seconds: 90),
      headers: _headers,
      body: jsonEncode({'images': images}),
    );
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    if (response.statusCode != 200) {
      throw Exception(body['error']?.toString() ?? 'Fotoğraf analiz edilemedi');
    }
    return body['analysis'] as Map<String, dynamic>?;
  }

  /// Sohbet asistanı — web'deki widget ile aynı uç nokta.
  Future<Map<String, dynamic>> chat(
    String message, {
    List<Map<String, String>>? history,
    Map<String, dynamic>? context,
  }) async {
    final payload = <String, dynamic>{
      'message': message,
      'history': history ?? [],
    };
    if (context != null) payload['context'] = context;
    final response = await _http.post(
      _uri('/api/chatbot'),
      timeout: const Duration(seconds: 60),
      headers: _headers,
      body: jsonEncode(payload),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Asistan yanıt veremedi'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  // ---------------------------------------------------------------------------
  // HESAP
  // ---------------------------------------------------------------------------

  /// Hazır (çizim) avatar seçer; kimlik "lorelei.42" biçimindedir.
  Future<void> setAvatarPreset(String preset) async {
    final response = await _http.put(_uri('/api/auth/avatar'), headers: _headers, body: jsonEncode({'preset': preset}));
    if (response.statusCode != 200) throw Exception(_errorOf(response, 'Profil resmi kaydedilemedi'));
    currentUser = await me() ?? currentUser;
  }

  /// Kendi fotoğrafını yükler (data URI). Sunucu denetler; uygunsuzsa hata iletisiyle reddeder.
  Future<void> uploadAvatarPhoto(String dataUrl) async {
    final response = await _http.post(_uri('/api/auth/avatar'), headers: _headers, body: jsonEncode({'image': dataUrl}));
    if (response.statusCode != 200) throw Exception(_errorOf(response, 'Fotoğraf kaydedilemedi'));
    currentUser = await me() ?? currentUser;
  }

  Future<void> removeAvatar() async {
    final response = await _http.delete(_uri('/api/auth/avatar'), headers: _headers);
    if (response.statusCode != 200) throw Exception(_errorOf(response, 'Profil resmi kaldırılamadı'));
    currentUser = await me() ?? currentUser;
  }

  Future<void> changePassword({
    required String currentPassword,
    required String newPassword,
  }) async {
    final response = await _http.post(
      _uri('/api/auth/change-password'),
      headers: _headers,
      body: jsonEncode({
        'currentPassword': currentPassword,
        'newPassword': newPassword,
        'confirmPassword': newPassword,
      }),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Şifre değiştirilemedi'));
    }
  }

  /// Uygulama tamamen kapalıyken bildirim (FCM) için cihaz jetonunu sunucuya
  /// kaydeder. Sunucuda FCM yapılandırılmamışsa (bkz. src/lib/fcm.ts) uç nokta
  /// yine 200 döner, yalnızca token'ı saklar — zararsız.
  Future<void> registerFcmToken(String token) async {
    final response = await _http.post(
      _uri('/api/push/register-fcm-token'),
      headers: _headers,
      body: jsonEncode({'token': token}),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Bildirim jetonu kaydedilemedi'));
    }
  }

  // ---------------------------------------------------------------------------
  // İŞLETME HESABI
  // ---------------------------------------------------------------------------

  Future<void> requestBusiness({
    required String businessName,
    required String businessPhone,
  }) async {
    final response = await _http.post(
      _uri('/api/business/request'),
      headers: _headers,
      body: jsonEncode({
        'businessName': businessName,
        'businessPhone': businessPhone,
      }),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Başvuru gönderilemedi'));
    }
    // Sunucu businessStatus'u güncelledi — oturumdaki kullanıcıyı tazele ki
    // profil ekranı yeniden açılmadan güncel durumu göstersin.
    currentUser = await me() ?? currentUser;
  }

  // ---------------------------------------------------------------------------
  // E-POSTA DEĞİŞTİRME (iki aşamalı: önce mevcut, sonra yeni adrese kod)
  // ---------------------------------------------------------------------------

  Future<Map<String, dynamic>> startEmailChange(String newEmail) async {
    final response = await _http.post(
      _uri('/api/auth/email-change/start'),
      headers: _headers,
      body: jsonEncode({'newEmail': newEmail}),
    );
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    if (response.statusCode != 200) {
      throw Exception(body['error']?.toString() ?? 'İşlem başlatılamadı');
    }
    return body;
  }

  Future<Map<String, dynamic>> verifyCurrentEmailCode(String code) async {
    final response = await _http.post(
      _uri('/api/auth/email-change/verify-current'),
      headers: _headers,
      body: jsonEncode({'code': code}),
    );
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    if (response.statusCode != 200) {
      throw Exception(body['error']?.toString() ?? 'Kod doğrulanamadı');
    }
    return body;
  }

  Future<Map<String, dynamic>> verifyNewEmailCode(String code) async {
    final response = await _http.post(
      _uri('/api/auth/email-change/verify-new'),
      headers: _headers,
      body: jsonEncode({'code': code}),
    );
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    if (response.statusCode != 200) {
      throw Exception(body['error']?.toString() ?? 'Kod doğrulanamadı');
    }
    currentUser = await me() ?? currentUser;
    return body;
  }

  Future<void> cancelEmailChange() async {
    await _http.post(_uri('/api/auth/email-change/cancel'), headers: _headers);
  }

  // ---------------------------------------------------------------------------
  // CANLI PİYASA ORTALAMASI + HAFTANIN FIRSATLARI
  // ---------------------------------------------------------------------------

  /// Tahmin formundaki paket listesi: model ailesinin yayındaki ilanlarında görülen paketler ({key, label, count}).
  Future<List<Map<String, dynamic>>> fetchVariants(String brand, String model, int year) async {
    final response = await _http.get(
      _uri('/api/variants', {'brand': brand, 'model': model, 'year': '$year'}),
      headers: _headers,
    );
    if (response.statusCode != 200) return [];
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['variants'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();
  }

  Future<Map<String, dynamic>?> fetchMarketAverage(
    String brand,
    String model,
  ) async {
    final response = await _http.get(
      _uri('/api/market-average', {'brand': brand, 'model': model}),
      headers: _headers,
    );
    if (response.statusCode != 200) return null;
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// Verilen sırayı koruyarak birden çok ilanı tek istekte getirir (son
  /// bakılanlar şeridi için).
  Future<List<CarListing>> fetchCarsByIds(List<String> ids) async {
    if (ids.isEmpty) return [];
    final response = await _http.get(
      _uri('/api/cars/by-ids', {'ids': ids.join(',')}),
      headers: _headers,
    );
    if (response.statusCode != 200) return [];
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['items'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(CarListing.fromJson)
        .toList();
  }

  /// "Haftanın fırsatları": web ile aynı 12 fırsat (etiketiyle: "Piyasanın %18 altı") ve toplam fırsat sayısı.
  /// Tamamı fetchCarsByQuery({'firsat': '1'}) ile sayfa sayfa gelir.
  Future<DealsResult> fetchDeals() async {
    final response = await _http.get(_uri('/api/deals'), headers: _headers);
    if (response.statusCode != 200) return const DealsResult(items: [], total: 0);
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    final items = (body['items'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map((e) => (
              car: CarListing.fromJson(e['car'] as Map<String, dynamic>? ?? e),
              label: e['label']?.toString() ?? 'Fırsat',
            ))
        .toList();
    return DealsResult(items: items, total: (body['total'] as num?)?.toInt() ?? items.length);
  }

  /// "En çok görüntülenenler" — web'deki TrendingStrip ile aynı veri kaynağı.
  Future<List<CarListing>> fetchTrending() async {
    final response = await _http.get(_uri('/api/trending'), headers: _headers);
    if (response.statusCode != 200) return [];
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['items'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .map(CarListing.fromJson)
        .toList();
  }

  /// Ana ekranın üst panosu: web ana sayfasıyla aynı veri (aktif ilan, son 24 saat, fırsat ve kıyas ilanı, kaynak
  /// site sayısı). Hata ya da ağ sorununda null döner; çağıran panoyu gizler, hata göstermez.
  Future<Map<String, dynamic>?> fetchMarketBoard() async {
    try {
      final response = await _http.get(_uri('/api/market-board'), headers: _headers);
      if (response.statusCode != 200) return null;
      return jsonDecode(response.body) as Map<String, dynamic>;
    } catch (_) {
      return null;
    }
  }

  /// Analiz verileri: markaya ve model yılına göre ortalama fiyat.
  Future<Map<String, dynamic>> fetchStats() async {
    final response = await _http.get(_uri('/api/stats'), headers: _headers);
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'İstatistikler yüklenemedi'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// Web'deki /analytics sayfasının verisi: özet göstergeler, bütçe segmentleri, markalar, yakıt/vites/kasa
  /// dağılımı, model yılı eğrisi (sunucuda 6 saat önbellekli).
  static const _analyticsCacheKey = 'analyticsOverview.v1';

  Future<Map<String, dynamic>> fetchAnalyticsOverview() async {
    final response = await _http.get(_uri('/api/analytics/overview'), headers: _headers);
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Analiz verileri yüklenemedi'));
    }
    final data = jsonDecode(response.body) as Map<String, dynamic>;
    // Sonraki açılışta ekran boş beklemesin diye son yanıt saklanır (~20 KB; veriler 6 saatte bir değişir).
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_analyticsCacheKey, response.body);
    } catch (_) {}
    return data;
  }

  /// Son başarılı analiz yanıtı (yoksa ya da bozuksa null): ekran açılır açılmaz gösterilir, yenisi arkada gelir.
  Future<Map<String, dynamic>?> cachedAnalyticsOverview() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_analyticsCacheKey);
      return raw == null ? null : jsonDecode(raw) as Map<String, dynamic>;
    } catch (_) {
      return null;
    }
  }

  static const _modelBreakdownCacheKey = 'modelBreakdown.v1';

  /// Değer kaybı sekmesinde son bakılan model (süzgeçsiz hali; marka/model listeleri de içinde, ~30 KB): sekme açılır
  /// açılmaz gösterilir, tazesi arkada gelir.
  Future<void> saveModelBreakdown(Map<String, dynamic> data) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_modelBreakdownCacheKey, jsonEncode(data));
    } catch (_) {}
  }

  Future<Map<String, dynamic>?> cachedModelBreakdown() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_modelBreakdownCacheKey);
      return raw == null ? null : jsonDecode(raw) as Map<String, dynamic>;
    } catch (_) {
      return null;
    }
  }

  /// Marka + model değer kaybı analizi (yıllara göre ortalama fiyat, km dilimleri, örnek ilanlar).
  /// Marka/model verilmezse yalnızca seçilebilir marka ve model listesi döner.
  /// [condition]: clean | painted | damaged (boşsa tümü); [kmMin]/[kmMax]: kilometre aralığı. Yanıt: yıllık eğri, durum
  /// eğrileri, km dilimleri ve regresyondan çıkan etkiler (yaş, 10 bin km, hasar, boya).
  Future<Map<String, dynamic>> fetchModelBreakdown({String? brand, String? model, String? condition, int? kmMin, int? kmMax}) async {
    final response = await _http.get(
      _uri('/api/analytics/model-breakdown', {
        // v: aile düzeyi süzgeç (eski yanıtlar CDN'de 6 saat kalmasın diye adres değişir).
        'v': '2',
        if (brand != null && brand.isNotEmpty) 'brand': brand,
        if (model != null && model.isNotEmpty) 'model': model,
        if (condition != null && condition.isNotEmpty) 'hasar': condition,
        if (kmMin != null) 'kmMin': '$kmMin',
        if (kmMax != null) 'kmMax': '$kmMax',
      }),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Model analizi yüklenemedi'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// Haritadaki kümeler (il/ilçe bazlı sayılar) + filtre seçenekleri.
  /// Dönen `options` (brands/cities/fuels) filtre açılır listelerini doldurur.
  Future<Map<String, dynamic>> fetchMap({
    String? brand,
    String? model,
    String? city,
    String? fuel,
    int? minPrice,
    int? maxPrice,
    bool discountOnly = false,
    bool excludeOutliers = false,
  }) async {
    final response = await _http.get(
      _uri('/api/map', {
        if (brand != null && brand.isNotEmpty) 'brand': brand,
        if (model != null && model.isNotEmpty) 'model': model,
        if (city != null && city.isNotEmpty) 'city': city,
        if (fuel != null && fuel.isNotEmpty) 'fuel': fuel,
        if (minPrice != null && minPrice > 0) 'minPrice': '$minPrice',
        if (maxPrice != null && maxPrice > 0) 'maxPrice': '$maxPrice',
        if (discountOnly) 'discountOnly': 'true',
        if (excludeOutliers) 'excludeOutliers': 'true',
      }),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Harita verisi alınamadı'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// Bir harita kümesindeki araçları çeker (ilçe veya il geneli).
  Future<List<Map<String, dynamic>>> fetchMapCars({
    required String key,
    String? sort,
    bool wholeCity = false,
    Map<String, String> filters = const {},
  }) async {
    final response = await _http.get(
      _uri('/api/map/cars', {
        ...filters,
        'key': key,
        'sort': ?sort,
        if (wholeCity) 'scope': 'city',
      }),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Bölgedeki araçlar alınamadı'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['items'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .toList();
  }

  // ---------------------------------------------------------------------------
  // YÖNETİM (ADMIN) & 7/24 DAEMON BOT TAKİBİ
  // ---------------------------------------------------------------------------

  /// Canlı ziyaretçi trafiği, ülke ve IP istatistikleri (yalnızca yönetici).
  Future<Map<String, dynamic>> fetchTrafficStats({String range = '24h'}) async {
    final response = await _http.get(
      _uri('/api/admin/traffic', {'range': range}),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Trafik istatistikleri alınamadı'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// Belirli bir IP adresinin tüm detaylı gezinti geçmişi (yalnızca yönetici).
  Future<Map<String, dynamic>> fetchIpDetail(String ip) async {
    final response = await _http.get(
      _uri('/api/admin/traffic', {'ip': ip}),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'IP gezinti geçmişi alınamadı'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// Mobil sayfa/ekran ziyareti loglama.
  Future<void> logVisit(String path) async {
    try {
      await _http.post(
        _uri('/api/stats/visit'),
        headers: _headers,
        body: jsonEncode({'path': path}),
      );
    } catch (_) {}
  }

  /// Sunucu motorunun durumu, bugünün toplamı, saatlik kayıtlar ve kaynak senkronları (yalnızca yönetici).
  Future<Map<String, dynamic>> fetchDaemonStats() async {
    final response = await _http.get(
      _uri('/api/admin/daemon-stats'),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Daemon istatistikleri alınamadı'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// Günlük özet: her kaynakta bekçi / otonom motor / elle yapılan taramaların yeni (+), arşive alınan (−) ve
  /// güncellenen (~) ilanları. [date] "GG.AA.YYYY" verilirse o gün, [range] verilirse son N gün gün gün (web panelindeki
  /// "Tümü (son 14 gün)"); ikisi de yoksa bugün.
  Future<Map<String, dynamic>> fetchDailySummary({String? date, int? range}) async {
    final response = await _http.get(
      _uri('/api/admin/daily-summary', range != null ? {'range': '$range'} : {'date': ?date}),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Günlük özet alınamadı'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// Motorun bir saatlik kaydının ayrıntısı: o saatte eklenen, fiyatı / bilgisi değişen ve arşive alınan ilanlar.
  Future<Map<String, dynamic>> fetchDaemonSlotDetail(String id) async {
    final response = await _http.get(
      _uri('/api/admin/daemon-stats/detail', {'id': id}),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Saat ayrıntısı alınamadı'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// Site özelliklerinin canlı durumu (web panelindeki "Site özellikleri"). [force] tüm kontrolleri hemen yeniden dener.
  Future<Map<String, dynamic>> fetchFeatureStatus({bool force = false}) async {
    final response = await _http.get(
      _uri('/api/admin/feature-status', {if (force) 'force': '1'}),
      timeout: const Duration(seconds: 70),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Site özelliklerinin durumu alınamadı'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// Genel talep formundan gelen kayıtlar. [status]: active (açık ve incelemede) | resolved | rejected | all.
  Future<List<Map<String, dynamic>>> fetchAdminRequests({String status = 'active'}) async {
    final response = await _http.get(
      _uri('/api/admin/requests', {'status': status}),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Talepler alınamadı'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['items'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();
  }

  /// Talebin durumunu (open | in_review | resolved | rejected) ya da kullanıcıya görünmeyen yönetici notunu günceller.
  Future<void> updateAdminRequest(String id, {String? status, String? adminNote}) async {
    final response = await _http.patch(
      _uri('/api/admin/requests/$id'),
      headers: _headers,
      body: jsonEncode({'status': ?status, 'adminNote': ?adminNote}),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Talep güncellenemedi'));
    }
  }

  /// Sunucu motoruna komut: action = start | stop | restart | set_mode (mode: hybrid | new_only | sweep_only).
  /// Dönen metin sunucunun kısa açıklamasıdır.
  Future<String> daemonControl(String action, {String? mode}) async {
    final response = await _http.post(
      _uri('/api/admin/daemon/control'),
      headers: _headers,
      body: jsonEncode({'action': action, 'mode': ?mode}),
    );
    final body = response.body.isEmpty ? <String, dynamic>{} : jsonDecode(response.body) as Map<String, dynamic>;
    if (response.statusCode != 200) {
      throw Exception(body['error']?.toString() ?? 'Komut gönderilemedi (${response.statusCode})');
    }
    return body['message']?.toString() ?? 'Komut gönderildi.';
  }

  /// Anlık sistem sağlığı (sorun listesi) — yalnızca yönetici.
  Future<Map<String, dynamic>> fetchAdminHealth() async {
    final response = await _http.get(_uri('/api/admin/health'), headers: _headers);
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Sistem sağlığı alınamadı'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// Kullanıcı listesi (ad/e-posta aramalı, 30'ar kayıt) — yalnızca yönetici.
  Future<Map<String, dynamic>> fetchAdminUsers({String q = '', int page = 1}) async {
    final response = await _http.get(
      _uri('/api/admin/users', {if (q.isNotEmpty) 'q': q, 'page': '$page'}),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Kullanıcılar alınamadı'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// Yönetim uçlarının ortak okuması: yanıt 200 değilse sunucunun mesajıyla (yoksa [fallback]) hata verir.
  Future<Map<String, dynamic>> _adminGet(String path, String fallback, [Map<String, String>? query]) async {
    final response = await _http.get(_uri(path, query), headers: _headers);
    if (response.statusCode != 200) throw Exception(_errorOf(response, fallback));
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  Map<String, dynamic> _adminResult(http.Response response, String fallback) {
    if (response.statusCode != 200) throw Exception(_errorOf(response, fallback));
    final body = jsonDecode(response.body);
    return body is Map<String, dynamic> ? body : const {};
  }

  /// Yönetim giriş ekranı: sayaçlar, bekleyen işler ve son yönetici işlemleri (web panelindekiyle aynı özet).
  Future<Map<String, dynamic>> fetchAdminOverview() => _adminGet('/api/admin/overview', 'Yönetim özeti alınamadı');

  /// İlan listesi: [filter] all | user | pending | rejected. Yanıtta süzgeçlerin sayıları da (counts) var.
  Future<Map<String, dynamic>> fetchAdminListings({String filter = 'all', int limit = 50}) =>
      _adminGet('/api/admin/listings', 'İlanlar alınamadı', {'filter': filter, 'limit': '$limit'});

  /// Üye ilanını yayına al ya da reddet; sebep üyeye profilinde ve bildirimde gösterilir.
  Future<void> moderateListing(String carId, {required bool approve, String reason = ''}) async {
    final response = await _http.post(
      _uri('/api/admin/listings'),
      headers: _headers,
      body: jsonEncode({'carId': carId, 'action': approve ? 'approve' : 'reject', 'reason': reason}),
    );
    _adminResult(response, 'İlan güncellenemedi');
  }

  /// İlanı kalıcı olarak siler (yalnızca yönetici; üyenin kendi ilanı için [deleteListing] kullanılır).
  Future<void> adminDeleteCar(String carId) async {
    final response = await _http.delete(_uri('/api/cars/$carId'), headers: _headers);
    _adminResult(response, 'İlan silinemedi');
  }

  /// En uzun süredir doğrulanmayan (ya da [sortBy] createdAt ise ilk eklenen) aktif ilanlar.
  Future<Map<String, dynamic>> fetchOldestListings({int page = 1, String source = 'all', String sortBy = 'lastVerifiedAt'}) => _adminGet(
        '/api/admin/listings/oldest',
        'Eski ilanlar alınamadı',
        {'page': '$page', 'limit': '25', 'source': source, 'sortBy': sortBy},
      );

  /// İlanın kaynağına bakar ([action] verify) ya da bakmadan arşive alır (archive). Arabam ilanı evdeki bekçiye bırakılır:
  /// yanıt `status: queued` ve `requestId` taşır, sonuç [fetchVerifyResult] ile sorulur.
  Future<Map<String, dynamic>> verifyListing(String carId, {String action = 'verify'}) async {
    final response = await _http.post(
      _uri('/api/admin/listings/verify'),
      timeout: const Duration(seconds: 60),
      headers: _headers,
      body: jsonEncode({'carId': carId, 'action': action}),
    );
    return _adminResult(response, 'İlan denenemedi');
  }

  Future<Map<String, dynamic>> fetchVerifyResult(String requestId) =>
      _adminGet('/api/admin/listings/verify', 'Sonuç alınamadı', {'requestId': requestId});

  /// Sıradaki en eski [limit] ilanı kaynağında dener; yayından kalkanı arşive alır.
  Future<Map<String, dynamic>> bulkCleanListings({int limit = 50, String source = 'all'}) async {
    final response = await _http.post(
      _uri('/api/admin/listings/bulk-clean'),
      timeout: const Duration(seconds: 90),
      headers: _headers,
      body: jsonEncode({'limit': limit, 'source': source}),
    );
    return _adminResult(response, 'Toplu deneme yapılamadı');
  }

  /// Sitede az ilanı olan marka ve modeller ([scope] missing | all).
  Future<Map<String, dynamic>> fetchRareModels({int page = 1, String scope = 'missing'}) =>
      _adminGet('/api/admin/rare-models', 'Model listesi alınamadı', {'page': '$page', 'scope': scope});

  /// İlanlara yazılan son yorumlar (en çok 100).
  Future<List<Map<String, dynamic>>> fetchAdminComments() async {
    final body = await _adminGet('/api/admin/comments', 'Yorumlar alınamadı');
    return (body['comments'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();
  }

  Future<void> deleteAdminComment(String commentId) async {
    final response = await _http.delete(
      _uri('/api/admin/comments'),
      headers: _headers,
      body: jsonEncode({'commentId': commentId, 'reason': 'Yönetici paneli üzerinden silindi'}),
    );
    _adminResult(response, 'Yorum silinemedi');
  }

  /// Bildirilen üyeyi uyarır ([action] warn) ya da [days] gün susturur (mute).
  Future<void> moderateUser(String userId, {required String action, int? days}) async {
    final response = await _http.post(
      _uri('/api/admin/users/$userId/moderate'),
      headers: _headers,
      body: jsonEncode({'action': action, 'days': ?days}),
    );
    _adminResult(response, 'İşlem yapılamadı');
  }

  /// Üyenin yüklediği profil fotoğrafını kaldırır (otomatik denetimden kaçmış olabilir).
  Future<void> removeUserPhoto(String userId) async {
    final response = await _http.delete(_uri('/api/admin/users/$userId/avatar'), headers: _headers);
    _adminResult(response, 'Fotoğraf kaldırılamadı');
  }

  /// Elle taramaların kayıtları ve bugünün toplamı (`logs`, `today`).
  Future<Map<String, dynamic>> fetchManualScrapeReport() => _adminGet('/api/admin/manual-scrapes', 'Tarama kayıtları alınamadı');

  /// Bir elle taramada işlenen araçlar.
  Future<List<Map<String, dynamic>>> fetchManualScrapeVehicles(String logId) async {
    final body = await _adminGet('/api/admin/manual-scrapes/$logId/vehicles', 'Araç listesi alınamadı');
    return (body['vehicles'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();
  }

  /// Evdeki bilgisayarda çalışan Arabam bekçisinin durumu, son [days] günün özeti ve doğrulama kuyruğu (yalnızca yönetici).
  Future<Map<String, dynamic>> fetchHomeWatcher({int days = 14}) =>
      _adminGet('/api/admin/home-watcher', 'Bekçi durumu alınamadı', {'days': '$days'});

  /// Bekçinin bir günü (GG.AA.YYYY) saat saat: 24 satır, çalışmadığı saatler sıfır.
  Future<List<Map<String, dynamic>>> fetchHomeWatcherHours(String date) async {
    final response = await _http.get(
      _uri('/api/admin/home-watcher', {'date': date}),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Saatlik döküm alınamadı'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['hours'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .toList();
  }

  /// Bekçinin bir saatte arşive taşıdığı (kind: archived) ya da eklediği (kind: inserted) ilanlar.
  Future<List<Map<String, dynamic>>> fetchHomeWatcherItems(
    String date,
    int hour,
    String kind,
  ) async {
    final response = await _http.get(
      _uri('/api/admin/home-watcher', {
        'date': date,
        'hour': '$hour',
        'kind': kind,
      }),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'İlan listesi alınamadı'));
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    return (body['items'] as List<dynamic>? ?? [])
        .whereType<Map<String, dynamic>>()
        .toList();
  }

  /// Bekçinin henüz hiç kontrol etmediği Arabam ilanları (sayfa başına 20; yalnızca yönetici).
  Future<Map<String, dynamic>> fetchUnverifiedListings(int page) async {
    final response = await _http.get(
      _uri('/api/admin/unverified', {'page': '$page'}),
      headers: _headers,
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Liste alınamadı'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// Yönetici şikayet listesi (açık raporlar).
  Future<List<Map<String, dynamic>>> fetchAdminReports() async {
    final body = await _adminGet('/api/admin/reports', 'Şikayetler alınamadı');
    return (body['items'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();
  }

  /// Şikayeti incele/kapat.
  Future<void> resolveReport(String id, String status) async {
    final response = await _http.patch(
      _uri('/api/admin/reports/$id'),
      headers: _headers,
      body: jsonEncode({'status': status}),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Şikayet güncellenemedi'));
    }
  }

  /// Bekleyen işletme başvuruları.
  Future<List<Map<String, dynamic>>> fetchPendingBusiness() async {
    final body = await _adminGet('/api/admin/business', 'Başvurular alınamadı');
    return (body['items'] as List<dynamic>? ?? []).whereType<Map<String, dynamic>>().toList();
  }

  /// İşletme başvurusunu onayla veya reddet.
  Future<void> reviewBusiness(
    String userId, {
    required bool approve,
    String? reason,
  }) async {
    final response = await _http.post(
      _uri('/api/admin/business'),
      headers: _headers,
      body: jsonEncode({
        'userId': userId,
        'approve': approve,
        'reason': reason ?? '',
      }),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'İşletme işlemi başarısız'));
    }
  }

  /// Manuel Scraper Fazı Tetikleme.
  Future<Map<String, dynamic>> triggerScrape({
    String? source,
    int? limit,
    String? mode,
    bool dryRun = false,
  }) async {
    final response = await _http.post(
      _uri('/api/scrape/run'),
      timeout: const Duration(minutes: 10),
      headers: _headers,
      body: jsonEncode({
        if (source != null && source.isNotEmpty) 'source': source,
        if (mode != null && mode.isNotEmpty) 'mode': mode,
        if (limit != null && limit > 0) 'limit': limit,
        'dryRun': dryRun,
      }),
    );
    if (response.statusCode != 200) {
      throw Exception(_errorOf(response, 'Tarama başlatılamadı'));
    }
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  /// Uygulama surum kontrolu (OTA Guncelleme).
  /// Cihazin islemci mimarisi de gonderilir: sunucu mimariye gore bolunmus kucuk paketi
  /// (~23 MB) verebilsin, evrensel paketi (~65 MB) degil (bkz. services/device_abi.dart).
  Future<Map<String, dynamic>?> checkAppVersion() async {
    try {
      final abi = await deviceAbi();
      final uri = _uri('/api/app-version', abi == null ? null : {'abi': abi});
      final response = await http.get(uri, headers: _headers).timeout(const Duration(seconds: 8));
      if (response.statusCode != 200) return null;
      return jsonDecode(response.body) as Map<String, dynamic>;
    } catch (_) {
      return null;
    }
  }
}
