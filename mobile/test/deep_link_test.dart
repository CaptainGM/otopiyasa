import 'package:flutter_test/flutter_test.dart';
import 'package:otopiyasa/utils/deep_link.dart';

void main() {
  const id = '65f1a2b3c4d5e6f701234567';

  group('carIdFromDeepLink', () {
    test('web bağlantısını çözer', () {
      expect(carIdFromDeepLink('https://otopiyasa.app/cars/$id'), id);
    });

    test('özel şemayı çözer (cars host kısmına düşer)', () {
      expect(carIdFromDeepLink('otopiyasa://cars/$id'), id);
    });

    test('sondaki eğik çizgiyi ve sorgu dizesini yok sayar', () {
      expect(carIdFromDeepLink('https://otopiyasa.app/cars/$id/'), id);
      expect(carIdFromDeepLink('https://otopiyasa.app/cars/$id?utm=bildirim'), id);
    });

    test('ilan olmayan bağlantılarda null döner', () {
      expect(carIdFromDeepLink(null), isNull);
      expect(carIdFromDeepLink(''), isNull);
      expect(carIdFromDeepLink('   '), isNull);
      expect(carIdFromDeepLink('https://otopiyasa.app/offers/$id'), isNull);
      expect(carIdFromDeepLink('https://otopiyasa.app/'), isNull);
      expect(carIdFromDeepLink('rastgele metin'), isNull);
    });

    test('geçersiz kimlikleri kabul etmez', () {
      expect(carIdFromDeepLink('https://otopiyasa.app/cars/kisa'), isNull);
      expect(carIdFromDeepLink('https://otopiyasa.app/cars/$id$id'), isNull);
    });
  });

  group('offerIdFromDeepLink', () {
    test('teklif bağlantısından kimliği çözer', () {
      expect(offerIdFromDeepLink('/offers/$id'), id);
      expect(offerIdFromDeepLink('https://otopiyasa.app/offers/$id'), id);
      expect(offerIdFromDeepLink('https://otopiyasa.app/offers/$id/'), id);
    });

    test('kimliksiz teklif bağlantısı listeyi açar (boş metin)', () {
      expect(offerIdFromDeepLink('https://otopiyasa.app/offers'), '');
      expect(offerIdFromDeepLink('/offers'), '');
    });

    test('teklif olmayan ya da bozuk bağlantılarda null döner', () {
      expect(offerIdFromDeepLink(null), isNull);
      expect(offerIdFromDeepLink('/cars/$id'), isNull);
      expect(offerIdFromDeepLink('/offers/kisa'), isNull);
      expect(offerIdFromDeepLink('/offers/$id/fazla'), isNull);
      // Teklif bağlantısı ilan sanılmaz.
      expect(carIdFromDeepLink('/offers/$id'), isNull);
    });
  });

  group('verifyEmailFromDeepLink / resetPasswordFromDeepLink', () {
    const token = 'a1b2c3d4e5f6';

    test('doğrulama bağlantısının e-postasını ve biletini çözer', () {
      final link = verifyEmailFromDeepLink('https://otopiyasa.app/verify-email?email=ali%40ornek.com&token=$token');
      expect(link?.email, 'ali@ornek.com');
      expect(link?.token, token);
      // Flutter'ın verdiği göreli yol da çözülür.
      expect(verifyEmailFromDeepLink('/verify-email?email=ali%40ornek.com&token=$token')?.email, 'ali@ornek.com');
    });

    test('"+" içeren adres korunur (kodlu da çözülmüş de gelse)', () {
      expect(verifyEmailFromDeepLink('/verify-email?email=ali%2Btest%40ornek.com&token=$token')?.email, 'ali+test@ornek.com');
      // Android sorguyu çözülmüş verirse "+" boşluk olarak okunur; yine "+" olmalı.
      expect(verifyEmailFromDeepLink('/verify-email?email=ali+test@ornek.com&token=$token')?.email, 'ali+test@ornek.com');
    });

    test('şifre sıfırlama bağlantısını ayrı çözer', () {
      final link = resetPasswordFromDeepLink('https://otopiyasa.app/reset-password?email=ali%40ornek.com&token=$token');
      expect(link?.email, 'ali@ornek.com');
      expect(link?.token, token);
      expect(verifyEmailFromDeepLink('/reset-password?email=ali%40ornek.com&token=$token'), isNull);
      expect(resetPasswordFromDeepLink('/verify-email?email=ali%40ornek.com&token=$token'), isNull);
    });

    test('eksik e-posta ya da bilette null döner', () {
      expect(verifyEmailFromDeepLink(null), isNull);
      expect(verifyEmailFromDeepLink('/verify-email'), isNull);
      expect(verifyEmailFromDeepLink('/verify-email?email=ali%40ornek.com'), isNull);
      expect(verifyEmailFromDeepLink('/verify-email?token=$token'), isNull);
      expect(verifyEmailFromDeepLink('/verify-email?email=bozuk&token=$token'), isNull);
      expect(verifyEmailFromDeepLink('/cars/$id'), isNull);
      // Doğrulama bağlantısı ilan ya da radar sanılmaz.
      expect(carIdFromDeepLink('/verify-email?email=ali%40ornek.com&token=$token'), isNull);
      expect(radarIdFromDeepLink('/verify-email?email=ali%40ornek.com&token=$token'), isNull);
    });
  });

  group('radarIdFromDeepLink', () {
    test('radar bağlantısından kimliği çözer', () {
      expect(radarIdFromDeepLink('/radar?r=$id'), id);
      expect(radarIdFromDeepLink('https://otopiyasa.app/radar?r=$id'), id);
      expect(radarIdFromDeepLink('otopiyasa://radar?r=$id'), id);
    });

    test('kimliksiz radar bağlantısı listeyi açar (boş metin)', () {
      expect(radarIdFromDeepLink('https://otopiyasa.app/radar'), '');
      expect(radarIdFromDeepLink('/radar?r=bozuk'), '');
    });

    test('radar olmayan bağlantılarda null döner', () {
      expect(radarIdFromDeepLink(null), isNull);
      expect(radarIdFromDeepLink('/cars/$id'), isNull);
      expect(radarIdFromDeepLink('https://otopiyasa.app/'), isNull);
      // Radar bağlantısı ilan sanılmaz.
      expect(carIdFromDeepLink('/radar?r=$id'), isNull);
    });
  });
}
