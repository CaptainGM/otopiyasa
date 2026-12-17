import 'package:flutter/material.dart';
import 'package:otopiyasa/screens/detail_screen.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// İşlem kodlarının adı ve anlamı (web panelindeki AuditTimeline ile aynı).
const _actions = <String, (String, AdminLevel)>{
  'listing_approved': ('İlan onaylandı', AdminLevel.ok),
  'listing_restored': ('İlan arşivden geri alındı', AdminLevel.ok),
  'listing_rejected': ('İlan reddedildi', AdminLevel.bad),
  'listing_archived': ('İlan arşive alındı', AdminLevel.bad),
  'business_approved': ('İşletme onaylandı', AdminLevel.ok),
  'business_rejected': ('İşletme reddedildi', AdminLevel.bad),
  'report_reviewed': ('Şikayet incelendi', AdminLevel.ok),
  'report_dismissed': ('Şikayet reddedildi', AdminLevel.mute),
  'car_deleted': ('İlan silindi', AdminLevel.bad),
  'comment_deleted': ('Yorum silindi', AdminLevel.bad),
  'user_warned': ('Kullanıcı uyarıldı', AdminLevel.warn),
  'user_muted': ('Kullanıcı susturuldu', AdminLevel.bad),
  'request_updated': ('Talep güncellendi', AdminLevel.warn),
};

/// Yönetici işlemlerinin zaman çizgisi. İlanla ilgili satıra dokununca ilan açılır.
class AdminAuditList extends StatelessWidget {
  const AdminAuditList({super.key, required this.rows});

  final List<Map<String, dynamic>> rows;

  @override
  Widget build(BuildContext context) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [for (var i = 0; i < rows.length; i++) _entry(context, rows[i], last: i == rows.length - 1)],
      );

  Widget _entry(BuildContext context, Map<String, dynamic> row, {required bool last}) {
    final c = AppColors.of(context);
    final action = row['action']?.toString() ?? '';
    final (label, level) = _actions[action] ?? (action, AdminLevel.mute);
    final target = row['targetLabel']?.toString() ?? '';
    final reason = row['reason']?.toString() ?? '';
    final actor = row['actor']?.toString() ?? '';
    final at = DateTime.tryParse(row['createdAt']?.toString() ?? '');
    final carId = action.startsWith('listing_') ? row['targetId']?.toString() : null;

    final body = Padding(
      padding: EdgeInsets.only(bottom: last ? 4 : 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: Text(label, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, height: 1.3))),
              if (at != null) ...[
                const SizedBox(width: 10),
                Padding(padding: const EdgeInsets.only(top: 1), child: Text(relativeTimeTr(at), style: TextStyle(fontSize: 12, color: c.muted))),
              ],
            ],
          ),
          if (target.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Text(target, style: TextStyle(fontSize: 13, height: 1.35, color: carId == null ? c.muted : adminAccentText(context))),
            ),
          if (actor.isNotEmpty || reason.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Text([actor, reason].where((s) => s.isNotEmpty).join(': '), style: TextStyle(fontSize: 12.5, height: 1.35, color: c.muted)),
            ),
        ],
      ),
    );

    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            width: 12,
            child: Stack(
              alignment: Alignment.topCenter,
              children: [
                if (!last) Positioned(top: 12, bottom: -4, child: Container(width: 1, color: c.borderStrong)),
                Positioned(top: 4, child: AdminDot(AdminTone.of(context).level(level), size: 10)),
              ],
            ),
          ),
          const SizedBox(width: 13),
          Expanded(
            child: carId == null
                ? body
                : InkWell(onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => DetailScreen(carId: carId))), child: body),
          ),
        ],
      ),
    );
  }
}
