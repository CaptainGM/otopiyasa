import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:otopiyasa/models/offer.dart';
import 'package:otopiyasa/screens/offer_thread_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/widgets/empty_state.dart';
import 'package:otopiyasa/widgets/listing_image.dart';

/// "Tekliflerim" — alıcı olarak verdiğim teklifler ve durumları.
///
/// Web'deki `/offers` ile aynı veri; satıcı tarafı (ilanlarıma gelen teklifler)
/// web'de `/listings` altında toplandığı için burada da ayrı sekmede duruyor.
class OffersScreen extends StatefulWidget {
  const OffersScreen({super.key});

  @override
  State<OffersScreen> createState() => _OffersScreenState();
}

class _OffersScreenState extends State<OffersScreen> {
  final _api = ApiService();
  final _money = NumberFormat.decimalPattern('tr_TR');

  late Future<List<Offer>> _future;
  String _role = 'buying';

  @override
  void initState() {
    super.initState();
    _future = _api.fetchMyOffers(role: _role);
  }

  void _reload() {
    setState(() => _future = _api.fetchMyOffers(role: _role));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Tekliflerim'),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(52),
          child: Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: SegmentedButton<String>(
              segments: const [
                ButtonSegment(value: 'buying', label: Text('Verdiğim')),
                ButtonSegment(value: 'selling', label: Text('İlanlarıma gelen')),
              ],
              selected: {_role},
              onSelectionChanged: (s) {
                setState(() {
                  _role = s.first;
                  _future = _api.fetchMyOffers(role: _role);
                });
              },
            ),
          ),
        ),
      ),
      body: RefreshIndicator(
        onRefresh: () async => _reload(),
        child: FutureBuilder<List<Offer>>(
          future: _future,
          builder: (context, snapshot) {
            if (snapshot.connectionState == ConnectionState.waiting) {
              return const Center(child: CircularProgressIndicator());
            }
            if (snapshot.hasError) {
              return _message(snapshot.error.toString().replaceFirst('Exception: ', ''));
            }
            final offers = snapshot.data ?? [];
            if (offers.isEmpty) {
              return ListView(
                children: [
                  _role == 'buying'
                      ? const EmptyState(
                          icon: Icons.local_offer_outlined,
                          title: 'Henüz teklif vermedin',
                          message: 'Bir üye ilanının sayfasındaki "Teklif ver" ile fiyat önerebilirsin; '
                              'satıcının yanıtı burada ve bildirimlerde görünür.',
                        )
                      : const EmptyState(
                          icon: Icons.inbox_outlined,
                          title: 'İlanlarına henüz teklif gelmedi',
                          message: 'Alıcıların tekliflerini burada görür, kabul eder ya da reddedersin.',
                        ),
                ],
              );
            }
            return ListView.builder(
              padding: const EdgeInsets.only(top: 6, bottom: 24),
              itemCount: offers.length,
              itemBuilder: (context, i) => _tile(offers[i]),
            );
          },
        ),
      ),
    );
  }

  /// Boş/hata durumunda da aşağı çekip yenilenebilsin diye kaydırılabilir liste.
  Widget _message(String text) => ListView(
        children: [
          Padding(
            padding: const EdgeInsets.all(32),
            child: Text(text, textAlign: TextAlign.center),
          ),
        ],
      );

  /// Teklif kartı: ilan başlığı kesilmez (eskiden "Chery Tiggo 7 Pro Excelle…"), fiyat ayrı satırda rakam yazısıyla,
  /// durum renkli rozet. Eskiden fiyat alt satıra kayınca ayırıcı "•" satır sonunda yalnız kalıyordu.
  Widget _tile(Offer offer) {
    final c = AppColors.of(context);
    final accentText = AppTheme.accentTextFor(Theme.of(context).brightness);
    final statusColor = switch (offer.status) {
      'accepted' => c.cheap,
      'rejected' => c.pricey,
      'expired' => c.muted,
      _ => accentText,
    };
    final who = offer.role == 'seller' ? 'Alıcı: ${offer.counterpartName}' : 'Satıcı: ${offer.counterpartName}';

    return Card(
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 10),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () async {
          await Navigator.of(context).push(
            MaterialPageRoute(builder: (_) => OfferThreadScreen(offerId: offer.id)),
          );
          // Kanalda kabul/ret yapılmış olabilir → liste tazelensin.
          _reload();
        },
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              ClipRRect(
                borderRadius: BorderRadius.circular(10),
                child: SizedBox(
                  width: 76,
                  height: 58,
                  child: offer.carImage.isEmpty
                      ? Container(color: c.surface2, child: Icon(Icons.directions_car_outlined, color: c.faint))
                      : ListingImage(url: offer.carImage, cacheWidth: 228),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(offer.carTitle, style: AppText.display(size: 14.5, weight: FontWeight.w600)),
                    const SizedBox(height: 4),
                    Text(who, style: TextStyle(fontSize: 12.5, color: c.muted)),
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 8,
                      runSpacing: 6,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text('${_money.format(offer.amount)} ₺', style: AppText.num(size: 15, weight: FontWeight.w700)),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                          decoration: BoxDecoration(
                            color: statusColor.withValues(alpha: 0.12),
                            borderRadius: BorderRadius.circular(20),
                            border: Border.all(color: statusColor.withValues(alpha: 0.4)),
                          ),
                          child: Text(offer.statusLabel, style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w700, color: statusColor)),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
