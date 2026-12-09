/// Bildirimlere ve paylaşılan bağlantılara dokunulduğunda hangi ilanın açılacağını çözer.
///
/// İki biçim desteklenir:
///  - Web bağlantısı: `https://otopiyasa.app/cars/<id>`  → pathSegments = ["cars", "<id>"]
///  - Özel şema:      `otopiyasa://cars/<id>`            → pathSegments = ["<id>"]
///    (özel şemada "cars" host kısmına düşer, bu yüzden tek parça kalır)
///
/// Saf fonksiyon: navigasyon bağlamı gerektirmez, testten doğrudan çağrılabilir.
library;

final RegExp _objectId = RegExp(r'^[0-9a-f]{24}$', caseSensitive: false);

String? carIdFromDeepLink(String? link) {
  if (link == null || link.trim().isEmpty) return null;
  final uri = Uri.tryParse(link.trim());
  if (uri == null) return null;

  final segments = uri.pathSegments.where((segment) => segment.isNotEmpty).toList();
  if (segments.length >= 2 && segments[0] == 'cars') return _validId(segments[1]);
  if (segments.length == 1) return _validId(segments[0]);
  return null;
}

String? _validId(String value) => _objectId.hasMatch(value) ? value : null;

/// Teklif bağlantısı (teklif e-postası ve bildirimi): `/offers/<id>` → teklif kimliği (sohbet ekranı); `/offers` → boş metin
/// (teklif listesi); başka yol → null.
String? offerIdFromDeepLink(String? link) {
  final uri = _parse(link);
  if (uri == null) return null;
  final segments = uri.pathSegments.where((segment) => segment.isNotEmpty).toList();
  if (segments.isEmpty || segments[0] != 'offers' || segments.length > 2) return null;
  if (segments.length == 1) return '';
  return _validId(segments[1]);
}

/// E-postadaki doğrulama ya da şifre sıfırlama bağlantısının e-posta adresi ve bileti.
typedef EmailTokenLink = ({String email, String token});

/// Doğrulama e-postasındaki bağlantı: `https://otopiyasa.app/verify-email?email=…&token=…`.
EmailTokenLink? verifyEmailFromDeepLink(String? link) => _emailTokenLink(link, 'verify-email');

/// Şifre sıfırlama e-postasındaki bağlantı: `https://otopiyasa.app/reset-password?email=…&token=…`.
EmailTokenLink? resetPasswordFromDeepLink(String? link) => _emailTokenLink(link, 'reset-password');

EmailTokenLink? _emailTokenLink(String? link, String path) {
  final uri = _parse(link);
  if (uri == null) return null;
  final segments = uri.pathSegments.where((segment) => segment.isNotEmpty).toList();
  if (segments.length != 1 || segments[0] != path) return null;
  // Android bağlantıyı Flutter'a çözülmüş sorguyla verebiliyor: adresteki "%2B" ("+") yeniden okununca boşluğa dönüşür
  // (ad+etiket@gmail.com → "ad etiket@gmail.com"). E-posta adresinde boşluk olamayacağı için boşluk "+" sayılır.
  final email = (uri.queryParameters['email'] ?? '').trim().replaceAll(' ', '+');
  final token = (uri.queryParameters['token'] ?? '').trim();
  if (!email.contains('@') || token.isEmpty) return null;
  return (email: email, token: token);
}

Uri? _parse(String? link) {
  if (link == null || link.trim().isEmpty) return null;
  return Uri.tryParse(link.trim());
}

/// Radar bildirimi: `/radar?r=<id>` (birden çok eşleşme) → radar kimliği; `/radar` → boş metin (radar listesi);
/// başka yol → null. Web bağlantısı (`https://otopiyasa.app/radar?r=…`), göreli yol ve özel şema
/// (`otopiyasa://radar?r=…`, "radar" host kısmına düşer) desteklenir.
String? radarIdFromDeepLink(String? link) {
  if (link == null || link.trim().isEmpty) return null;
  final uri = Uri.tryParse(link.trim());
  if (uri == null) return null;
  final segments = uri.pathSegments.where((segment) => segment.isNotEmpty).toList();
  final isRadar = (segments.length == 1 && segments[0] == 'radar') ||
      (segments.isEmpty && uri.host == 'radar');
  if (!isRadar) return null;
  final id = uri.queryParameters['r'] ?? '';
  return _objectId.hasMatch(id) ? id : '';
}
