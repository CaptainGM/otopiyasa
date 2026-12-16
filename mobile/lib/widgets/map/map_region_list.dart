import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/map_view.dart';
import 'package:otopiyasa/utils/tr_text.dart';
import 'package:otopiyasa/widgets/empty_state.dart';
import 'package:otopiyasa/widgets/map/map_filters.dart';

/// Haritanın altındaki sürüklenen liste: önce iller, bir il seçilince onun ilçeleri (web'deki MapRegionList). Haritada yapılan her
/// şey buradan da yapılır; telefonda adı haritaya sığmayan iller burada okunur.
class MapRegionList extends StatefulWidget {
  const MapRegionList({
    super.key,
    required this.controller,
    required this.clusters,
    required this.city,
    required this.loading,
    required this.error,
    required this.filters,
    required this.onFilters,
    required this.onRetry,
    required this.onCity,
    required this.onDistrict,
    required this.onWholeCity,
    required this.onSearch,
  });

  final ScrollController controller;
  final List<MapCluster> clusters;

  /// Seçili il; null iken bütün iller.
  final String? city;
  final bool loading;
  final String? error;
  final MapFilters filters;
  final ValueChanged<MapFilters> onFilters;
  final VoidCallback onRetry;
  final ValueChanged<String> onCity;
  final ValueChanged<MapCluster> onDistrict;
  final ValueChanged<CityTotal> onWholeCity;

  /// Arama kutusuna dokunuldu: pencere büyür, klavye listeyi örtmez.
  final VoidCallback onSearch;

  @override
  State<MapRegionList> createState() => _MapRegionListState();
}

class _MapRegionListState extends State<MapRegionList> {
  final _money = NumberFormat.decimalPattern('tr_TR');
  final _query = TextEditingController();

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final totals = cityTotals(widget.clusters);
    final city = widget.city;
    final query = trLower(_query.text.trim());
    final rows = city == null
        ? [
            for (final t in totals)
              if (trLower(t.city).contains(query)) (name: t.city, count: t.count, onTap: () => widget.onCity(t.city)),
          ]
        : [
            for (final c in widget.clusters.where((c) => c.city == city).toList()..sort((a, b) => b.count.compareTo(a.count)))
              (name: c.name, count: c.count, onTap: () => widget.onDistrict(c)),
          ];
    final most = rows.fold(1, (max, r) => r.count > max ? r.count : max);
    final media = MediaQuery.of(context);

    return CustomScrollView(
      controller: widget.controller,
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      slivers: [
        SliverToBoxAdapter(child: _handle(context)),
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(20, 4, 20, 0),
          sliver: SliverToBoxAdapter(child: city == null ? _countryHead(context, totals) : _cityHead(context, totals.where((t) => t.city == city).firstOrNull)),
        ),
        if (widget.filters.active.isNotEmpty) SliverPadding(padding: const EdgeInsets.fromLTRB(20, 12, 20, 0), sliver: SliverToBoxAdapter(child: _chips(context))),
        const SliverToBoxAdapter(child: SizedBox(height: 10)),
        if (widget.loading && widget.clusters.isEmpty)
          SliverList.builder(itemCount: 8, itemBuilder: (context, _) => const _RowSkeleton())
        else if (widget.error != null && widget.clusters.isEmpty)
          SliverToBoxAdapter(
            child: EmptyState(
              icon: Icons.cloud_off_outlined,
              title: 'İlanlar yüklenemedi',
              message: widget.error!,
              actionLabel: 'Tekrar dene',
              actionIcon: Icons.refresh,
              onAction: widget.onRetry,
              compact: true,
            ),
          )
        else if (rows.isEmpty)
          SliverToBoxAdapter(
            child: EmptyState(
              icon: Icons.search_off_rounded,
              title: query.isEmpty ? 'İlan bulunamadı' : 'Bu adla il yok',
              message: query.isEmpty ? 'Seçtiğin süzgeçlere uyan ilan yok.' : 'İlan olan iller arasında "${_query.text.trim()}" geçmiyor.',
              compact: true,
            ),
          )
        else
          SliverList.builder(
            itemCount: rows.length,
            itemBuilder: (context, i) => _RegionRow(name: rows[i].name, count: _money.format(rows[i].count), share: rows[i].count / most, onTap: rows[i].onTap),
          ),
        SliverToBoxAdapter(child: SizedBox(height: 16 + media.padding.bottom + media.viewInsets.bottom)),
      ],
    );
  }

  Widget _handle(BuildContext context) => Center(
        child: Container(
          width: 40,
          height: 4,
          margin: const EdgeInsets.symmetric(vertical: 11),
          decoration: BoxDecoration(color: AppColors.of(context).borderStrong, borderRadius: BorderRadius.circular(2)),
        ),
      );

  Widget _countryHead(BuildContext context, List<CityTotal> totals) {
    final c = AppColors.of(context);
    final count = totals.fold(0, (sum, t) => sum + t.count);
    final empty = widget.clusters.isEmpty;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(empty ? 'İlan haritası' : '${totals.length} ilde ${_money.format(count)} ilan', style: AppText.display(size: 21, weight: FontWeight.w700)),
        const SizedBox(height: 5),
        Text('Bir ile dokun, ilçeleri ve ilanları gör.', style: TextStyle(fontSize: 13.5, color: c.muted)),
        const SizedBox(height: 14),
        TextField(
          controller: _query,
          onTap: widget.onSearch,
          onChanged: (_) => setState(() {}),
          textInputAction: TextInputAction.search,
          decoration: InputDecoration(
            hintText: 'İl ara',
            prefixIcon: const Icon(Icons.search_rounded, size: 20),
            suffixIcon: _query.text.isEmpty ? null : IconButton(tooltip: 'Aramayı sil', icon: const Icon(Icons.close_rounded, size: 18), onPressed: () => setState(_query.clear)),
          ),
        ),
      ],
    );
  }

  Widget _cityHead(BuildContext context, CityTotal? total) {
    final c = AppColors.of(context);
    final count = total?.count ?? 0;
    final minPrice = total?.minPrice ?? 0;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(widget.city!, style: AppText.display(size: 24, weight: FontWeight.w700)),
        const SizedBox(height: 5),
        Text(minPrice > 0 ? '${_money.format(count)} ilan, en düşük ${_money.format(minPrice)} ₺' : '${_money.format(count)} ilan', style: TextStyle(fontSize: 13.5, color: c.muted)),
        if (total != null) ...[
          const SizedBox(height: 14),
          SizedBox(width: double.infinity, child: FilledButton(onPressed: () => widget.onWholeCity(total), child: const Text('İlanları listele'))),
        ],
      ],
    );
  }

  Widget _chips(BuildContext context) {
    final c = AppColors.of(context);
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        for (final f in widget.filters.active)
          Semantics(
            button: true,
            label: '${f.label} süzgecini kaldır',
            excludeSemantics: true,
            onTap: () => widget.onFilters(f.without),
            child: Material(
              color: c.surface2,
              shape: StadiumBorder(side: BorderSide(color: c.border)),
              child: InkWell(
                customBorder: const StadiumBorder(),
                onTap: () => widget.onFilters(f.without),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(13, 8, 10, 8),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Flexible(child: Text(f.label, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600))),
                      const SizedBox(width: 6),
                      Icon(Icons.close_rounded, size: 15, color: c.muted),
                    ],
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }
}

class _RegionRow extends StatelessWidget {
  const _RegionRow({required this.name, required this.count, required this.share, required this.onTap});

  final String name;
  final String count;
  final double share;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 11, 20, 11),
        child: Column(
          children: [
            Row(
              children: [
                Expanded(child: Text(name, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600))),
                const SizedBox(width: 12),
                Text(count, style: AppText.num(size: 14)),
              ],
            ),
            const SizedBox(height: 8),
            ClipRRect(
              borderRadius: BorderRadius.circular(2),
              child: SizedBox(
                height: 4,
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    ColoredBox(color: c.border),
                    FractionallySizedBox(
                      alignment: Alignment.centerLeft,
                      widthFactor: share.clamp(0.015, 1),
                      child: const DecoratedBox(decoration: BoxDecoration(color: AppTheme.accent, borderRadius: BorderRadius.all(Radius.circular(2)))),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _RowSkeleton extends StatelessWidget {
  const _RowSkeleton();

  @override
  Widget build(BuildContext context) => Container(
        height: 30,
        margin: const EdgeInsets.fromLTRB(20, 9, 20, 9),
        decoration: BoxDecoration(color: AppColors.of(context).surface2, borderRadius: BorderRadius.circular(8)),
      );
}
