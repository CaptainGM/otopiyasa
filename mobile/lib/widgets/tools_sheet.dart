import 'package:flutter/material.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/widgets/sheet_insets.dart';

/// Araçlar menüsündeki bir kutu.
typedef ToolItem = ({IconData icon, String title, String note, VoidCallback onTap});

/// Alt menünün ortasındaki düğmeden açılan araçlar: iki sütun kutu, her birinde ne işe yaradığı tek satırda yazar.
Future<void> showToolsSheet(BuildContext context, List<ToolItem> tools) => showModalBottomSheet<void>(
      context: context,
      useSafeArea: true,
      isScrollControlled: true,
      builder: (sheet) => SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(16, 0, 16, sheetBottomInset(sheet) + 16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 0, 4, 14),
              child: Text('Araçlar', style: AppText.display(size: 20, weight: FontWeight.w700)),
            ),
            for (var i = 0; i < tools.length; i += 2)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: IntrinsicHeight(
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Expanded(child: _ToolCard(tool: tools[i], sheet: sheet)),
                      const SizedBox(width: 10),
                      Expanded(child: i + 1 < tools.length ? _ToolCard(tool: tools[i + 1], sheet: sheet) : const SizedBox()),
                    ],
                  ),
                ),
              ),
          ],
        ),
      ),
    );

class _ToolCard extends StatelessWidget {
  const _ToolCard({required this.tool, required this.sheet});

  final ToolItem tool;
  final BuildContext sheet;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final dark = Theme.of(context).brightness == Brightness.dark;
    final radius = BorderRadius.circular(16);
    return Material(
      color: dark ? const Color(0xFF181B21) : AppTheme.bgLight,
      shape: RoundedRectangleBorder(borderRadius: radius, side: BorderSide(color: c.border)),
      child: InkWell(
        borderRadius: radius,
        onTap: () {
          Navigator.of(sheet).pop();
          tool.onTap();
        },
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(tool.icon, size: 24, color: c.accentText),
              const SizedBox(height: 12),
              Text(tool.title, style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w700, height: 1.2)),
              const SizedBox(height: 3),
              Text(tool.note, style: TextStyle(fontSize: 12, height: 1.35, color: c.muted)),
            ],
          ),
        ),
      ),
    );
  }
}
