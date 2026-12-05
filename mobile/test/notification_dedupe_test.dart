import 'package:flutter_test/flutter_test.dart';
import 'package:otopiyasa/services/notification_service.dart';

void main() {
  group('bildirim kimliği sırası', () {
    const older = '6b10718ca24eba37b8ec748f';
    const newer = '6b13dc05fa97a309a2f2920f';

    test('daha yeni kimlik kabul edilir', () {
      expect(NotificationService.isNewerId(newer, older), isTrue);
      expect(NotificationService.isNewerId(newer, null), isTrue);
      expect(NotificationService.isNewerId(newer, ''), isTrue);
    });

    test('eski ya da aynı kimlik sayacı geri almaz', () {
      expect(NotificationService.isNewerId(older, newer), isFalse);
      expect(NotificationService.isNewerId(newer, newer), isFalse);
    });
  });
}
