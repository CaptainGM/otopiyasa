import 'package:flutter/material.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/widgets/admin/admin_kit.dart';

/// Sitede en az ilanı olan marka ve modeller, kaynaktaki sayıyla yan yana (web panelindeki RareModelBoard).
class AdminRareModelsPage extends StatefulWidget {
  const AdminRareModelsPage({super.key});

  @override
  State<AdminRareModelsPage> createState() => _AdminRareModelsPageState();
}

class _AdminRareModelsPageState extends State<AdminRareModelsPage> {
  String _scope = 'missing';
  final List<Map<String, dynamic>> _rows = [];
  Map<String, dynamic>? _meta;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({int page = 1}) async {
    final scope = _scope;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final data = await ApiService().fetchRareModels(page: page, scope: scope);
      if (!mounted || scope != _scope) return;
      setState(() {
        if (page == 1) _rows.clear();
        _rows.addAll(adminMaps(data['rows']));
        _meta = data;
      });
    } catch (e) {
      if (mounted && scope == _scope) setState(() => _error = adminError(e));
    } finally {
      if (mounted && scope == _scope) setState(() => _loading = false);
    }
  }

  String _note() {
    final updated = DateTime.tryParse(_meta?['updatedAt']?.toString() ?? '');
    final catalog = DateTime.tryParse(_meta?['catalogAt']?.toString() ?? '');
    return [
      if (updated != null) 'Liste ${relativeTimeTr(updated)} hesaplandı.',
      if (catalog != null) 'Kaynaktaki sayılar ${relativeTimeTr(catalog)} okundu; scrape.bat 22 ile yenilenir.',
    ].join(' ');
  }

  @override
  Widget build(BuildContext context) {
    final counts = _meta?['counts'] as Map?;
    final page = adminInt(_meta?['page']);
    final total = adminInt(_meta?['total']);
    final note = _note();
    return AdminPage(
      title: 'Eksik modeller',
      note: 'Kaynakta olup sitede az görünen marka ve modeller. Örneği çoğalan modelin fiyat tahmini güçlenir.',
      onRefresh: _load,
      children: [
        AdminSeg<String>(
          selected: _scope,
          onChanged: (scope) {
            setState(() {
              _scope = scope;
              _rows.clear();
            });
            _load();
          },
          options: [
            AdminOption('missing', 'Eksik olanlar', count: (counts?['missing'] as num?)?.toInt()),
            AdminOption('all', 'Bütün modeller', count: (counts?['all'] as num?)?.toInt()),
          ],
        ),
        const SizedBox(height: 14),
        if (_error != null) ...[AdminFailure(_error!, onRetry: _load), const SizedBox(height: 14)],
        if (_rows.isEmpty && _loading)
          const AdminSkeleton(rows: 8, height: 58)
        else if (_rows.isEmpty && _error == null)
          AdminPanel(child: AdminEmpty(icon: Icons.check, title: _scope == 'missing' ? 'Kaynakta olup sitede eksik model kalmadı' : 'Liste boş'))
        else if (_rows.isNotEmpty)
          AdminPanel(
            flush: true,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AdminRows(topLine: false, [for (final row in _rows) _row(row)]),
                if (page < adminInt(_meta?['pages']))
                  AdminMore(busy: _loading, onPressed: () => _load(page: page + 1), summary: '${adminNumber(_rows.length)} / ${adminNumber(total)} model'),
              ],
            ),
          ),
        if (note.isNotEmpty) Padding(padding: const EdgeInsets.symmetric(horizontal: 4), child: Text(note, style: TextStyle(fontSize: 12.5, height: 1.45, color: AppColors.of(context).muted))),
      ],
    );
  }

  Widget _row(Map<String, dynamic> row) {
    final c = AppColors.of(context);
    final tone = AdminTone.of(context);
    final ours = adminInt(row['count']);
    final theirs = (row['sourceCount'] as num?)?.toInt();
    final note = adminPlain(row['note']);
    return AdminRow(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text.rich(
                  TextSpan(children: [
                    TextSpan(text: '${row['brand'] ?? ''} ', style: TextStyle(color: c.muted)),
                    TextSpan(text: '${row['model'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w600)),
                  ]),
                  style: const TextStyle(fontSize: 14.5, height: 1.3),
                ),
                if (note.isNotEmpty) ...[const SizedBox(height: 2), Text(note, style: TextStyle(fontSize: 12.5, height: 1.35, color: c.muted))],
              ],
            ),
          ),
          const SizedBox(width: 12),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                '${adminNumber(ours)} ilan',
                style: AppText.num(size: 14, weight: FontWeight.w600, color: ours == 0 ? tone.minus : ours < 5 ? tone.updated : null),
              ),
              const SizedBox(height: 2),
              Text(theirs == null ? 'kaynak bilinmiyor' : 'kaynakta ~${adminNumber(theirs)}', style: TextStyle(fontSize: 12.5, color: c.muted)),
            ],
          ),
        ],
      ),
    );
  }
}
